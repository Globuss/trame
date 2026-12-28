import type { FunctionBinding, KernelInputs, KernelLanguage, KernelResult } from '@trame/kernels'
import type {
  KernelCapabilities,
  KernelSessionRequest,
  ParquetRequest,
  RustLink,
} from '@trame/execution-contract'
import { RustBuilds } from './rustBuilds'
import { InteractiveKernels } from './interactiveKernels'
import { ParquetFiles } from './parquetFiles'

export type RunnerProfile = {
  id: string
  label: string
  version: string
  languages: KernelLanguage[]
  capabilities?: Partial<Record<KernelLanguage, KernelCapabilities>>
  reuseParquet?: true
  rustFunctions?: true
  timeoutMs: number
  memoryMiB: number
  maxFileMiB: number
  cpus: number
}
export type Catalog = { available: boolean; enabled: boolean; profiles: RunnerProfile[] }

// Un statut nul indique une connexion interrompue sans réponse exploitable.
export class RunnerRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'RunnerRequestError'
  }
}

export interface ExecutionPort {
  run(
    language: KernelLanguage,
    source: string,
    inputs: KernelInputs,
    interactive?: boolean,
    bindings?: FunctionBinding[],
    files?: Record<string, File>,
  ): Promise<KernelResult>
  dispose(): void
}

export type Calculation = {
  ticket?: string
  rustModules?: RustLink[]
  session?: KernelSessionRequest
  parquet?: ParquetRequest
  language: KernelLanguage
  source: string
  inputs: KernelInputs
  files: Record<string, File>
}

export interface RunnerGateway {
  catalog(signal: AbortSignal): Promise<Catalog>
  execute(
    profile: RunnerProfile,
    request: Calculation,
    signal: AbortSignal,
  ): Promise<KernelResult & { ticket?: string }>
}

export interface ProfileExecution extends ExecutionPort {
  readonly profile: RunnerProfile
  releaseFiles?(): void
  queryKernel?: InteractiveKernels['query']
}
export class IsolatedExecution implements ProfileExecution {
  private pending?: AbortController
  private readonly interactive: InteractiveKernels
  private readonly parquet: ParquetFiles
  private readonly builds = new RustBuilds()
  constructor(
    readonly profile: RunnerProfile,
    private readonly gateway: RunnerGateway,
  ) {
    this.interactive = new InteractiveKernels(profile, gateway)
    this.parquet = new ParquetFiles(profile, gateway)
  }
  async queryKernel(...args: Parameters<InteractiveKernels['query']>) {
    if (!this.pending) return this.interactive.query(...args)
  }
  async run(
    language: KernelLanguage,
    source: string,
    inputs: KernelInputs,
    interactive = false,
    bindings?: FunctionBinding[],
    files: Record<string, File> = {},
  ) {
    if (this.pending) throw new Error('Un calcul isolé est déjà en cours.')
    if (
      bindings?.length &&
      (!this.profile.rustFunctions ||
        (language !== 'javascript' && language !== 'typescript') ||
        interactive)
    )
      throw new Error('Ce profil ne gère pas ces appels de fonctions entre langages.')
    const rustModules = bindings?.length ? this.builds.link(bindings) : undefined
    if (!this.profile.languages.includes(language))
      throw new Error('Moteur absent du profil Podman sélectionné (' + language + ').')
    const attachments = Object.values(files)
    if (
      attachments.length &&
      language !== 'duckdb' &&
      !(language === 'python' && this.profile.capabilities?.python?.parquet && !interactive)
    )
      throw new Error('Utilisez DuckDB pour interroger un fichier Parquet.')
    if (
      attachments.length > 8 ||
      attachments.reduce((sum, file) => sum + file.size, 0) > this.profile.maxFileMiB * 1024 * 1024
    )
      throw new Error(
        'Limite Parquet de ce profil dépassée (' +
          this.profile.maxFileMiB +
          ' Mio, 8 fichiers maximum).',
      )
    const controller = new AbortController()
    this.pending = controller
    try {
      if (interactive)
        return await this.interactive.run({ language, source, inputs, files }, controller.signal)
      if (attachments.length && this.profile.reuseParquet)
        return await this.parquet.execute({ language, source, inputs, files }, controller.signal)
      const ticket = language === 'rust' ? this.builds.get(source) : undefined
      const { ticket: compiled, ...result } = await this.gateway.execute(
        this.profile,
        {
          language,
          source,
          inputs,
          files,
          ...(ticket && { ticket }),
          ...(rustModules && { rustModules }),
        },
        controller.signal,
      )
      controller.signal.throwIfAborted()
      if (language === 'rust' && compiled) this.builds.save(source, compiled)
      return result
    } finally {
      if (this.pending === controller) this.pending = undefined
    }
  }
  releaseFiles() {
    this.parquet.dispose()
  }
  dispose() {
    this.builds.clear()
    this.pending?.abort()
    this.pending = undefined
    this.interactive.dispose()
    this.parquet.dispose()
  }
}
