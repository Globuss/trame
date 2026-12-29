import {
  groupBindings,
  livePythonBindings,
  type FunctionBinding,
  type KernelInputs,
  type KernelLanguage,
  type KernelResult,
} from '@trame/kernels'
import {
  MAX_BINDINGS,
  linkedFileFormat,
  type KernelCapabilities,
  type KernelSessionRequest,
  type ParquetRequest,
  type PythonBindingGroup,
  type PythonSessionLink,
  type RustLink,
  type RelationPlan,
} from '@trame/execution-contract'
export type { RelationPlan } from '@trame/execution-contract'
import { RustBuilds } from './rustBuilds'
import { InteractiveKernels } from './interactiveKernels'
import { LinkedFiles } from './linkedFiles'

export type RunnerProfile = {
  id: string
  label: string
  version: string
  languages: KernelLanguage[]
  capabilities?: Partial<Record<KernelLanguage, KernelCapabilities>>
  csvFiles?: true
  reuseParquet?: true
  materializeViews?: true
  pythonFunctions?: true
  pythonSessionFunctions?: true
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
  runWithRelation?(
    source: string,
    inputs: KernelInputs,
    relation: RelationPlan,
    files: Record<string, File>,
    signal?: AbortSignal,
  ): Promise<KernelResult>
  run(
    language: KernelLanguage,
    source: string,
    inputs: KernelInputs,
    interactive?: boolean,
    bindings?: FunctionBinding[],
    files?: Record<string, File>,
    allowPreview?: boolean,
    signal?: AbortSignal,
  ): Promise<KernelResult>
  dispose(): void
}

export type Calculation = {
  relation?: RelationPlan
  allowPreview?: true
  ticket?: string
  publication?: string
  pythonSession?: PythonSessionLink
  pythonBindings?: PythonBindingGroup[]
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
  readonly runWithRelation?: ExecutionPort['runWithRelation']
  private pending?: AbortController
  private readonly interactive: InteractiveKernels
  private readonly linkedFiles: LinkedFiles
  private readonly builds = new RustBuilds()
  constructor(
    readonly profile: RunnerProfile,
    private readonly gateway: RunnerGateway,
  ) {
    this.interactive = new InteractiveKernels(profile, gateway)
    this.linkedFiles = new LinkedFiles(profile, gateway)
    if (profile.materializeViews && profile.capabilities?.python?.parquet) {
      this.runWithRelation = (source, inputs, relation, files, signal) =>
        this.calculate({ language: 'python', source, inputs, relation, files }, false, undefined, signal)
    }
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
    allowPreview = false,
    signal?: AbortSignal,
  ) {
    return this.calculate(
      {
        language,
        source,
        inputs,
        files,
        ...(language === 'duckdb' && allowPreview && { allowPreview: true }),
      },
      interactive,
      bindings,
      signal,
    )
  }
  private async calculate(
    request: Calculation,
    interactive: boolean,
    bindings?: FunctionBinding[],
    signal?: AbortSignal,
  ) {
    const { language, inputs, files, source } = request
    signal?.throwIfAborted()
    if (this.pending) throw new Error('Un calcul isolé est déjà en cours.')
    if (!this.profile.languages.includes(language))
      throw new Error('Moteur absent du profil Podman sélectionné (' + language + ').')
    if (bindings?.length && (interactive || (language !== 'javascript' && language !== 'typescript')))
      throw new Error('Ces fonctions nécessitent une cellule JavaScript ou TypeScript isolée.')
    const attachments = Object.values(files)
    const delimited = attachments.some((file) => linkedFileFormat(file.name) !== 'parquet')
    if (delimited && !this.profile.csvFiles)
      throw new Error(
        'Ce profil ne lit pas les CSV et TSV liés. Utilisez le navigateur ou un profil Podman à jour.',
      )
    if (
      attachments.length &&
      language !== 'duckdb' &&
      !(language === 'python' && this.profile.capabilities?.python?.parquet && !interactive)
    )
      throw new Error('Utilisez DuckDB pour interroger un fichier lié.')
    if (
      attachments.length > 8 ||
      attachments.reduce((sum, file) => sum + file.size, 0) > this.profile.maxFileMiB * 1024 * 1024
    )
      throw new Error(
        'Limite de fichiers de ce profil dépassée (' +
          this.profile.maxFileMiB +
          ' Mio, 8 fichiers maximum).',
      )
    const controller = new AbortController()
    this.pending = controller
    const cancel = () => {
      controller.abort()
      if (this.pending === controller) this.pending = undefined
    }
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      if (interactive)
        return await this.interactive.run({ language, source, inputs, files }, controller.signal)
      if (attachments.length && this.profile.reuseParquet)
        return await this.linkedFiles.execute(request, controller.signal)
      const ticket = language === 'rust' ? this.builds.get(source) : undefined
      const links = bindings?.length ? await this.link(bindings, inputs, controller.signal) : undefined
      controller.signal.throwIfAborted()
      const { ticket: compiled, ...result } = await this.gateway.execute(
        this.profile,
        {
          ...request,
          ...(ticket && { ticket }),
          ...links,
        },
        controller.signal,
      )
      controller.signal.throwIfAborted()
      if (language === 'rust' && compiled) this.builds.save(source, compiled)
      return result
    } finally {
      signal?.removeEventListener('abort', cancel)
      if (this.pending === controller) this.pending = undefined
    }
  }
  private async link(bindings: FunctionBinding[], inputs: KernelInputs, signal: AbortSignal) {
    if (bindings.length > MAX_BINDINGS)
      throw new Error('Limitez les liaisons à 64 fonctions par cellule.')
    const rust = bindings.filter((binding) => binding.language === 'rust')
    const python = bindings.filter((binding) => binding.language === 'python')
    if ((rust.length && !this.profile.rustFunctions) || (python.length && !this.profile.pythonFunctions))
      throw new Error('Ce profil ne gère pas ces appels de fonctions entre langages.')

    const links: Pick<Calculation, 'rustModules' | 'pythonBindings' | 'pythonSession'> = {}
    if (rust.length) links.rustModules = this.builds.link(rust)
    if (python.length) {
      if (links.rustModules?.some((module) => python.some((fn) => fn.alias === module.namespace)))
        throw new Error('Une fonction Python utilise déjà le nom d’un module Rust.')
      if (python.some((binding) => binding.publication !== undefined))
        links.pythonSession = await this.interactive.link(livePythonBindings(python, inputs), signal)
      else links.pythonBindings = groupBindings(python, inputs)
    }
    return links
  }
  releaseFiles() {
    this.linkedFiles.dispose()
  }
  dispose() {
    this.builds.clear()
    this.pending?.abort()
    this.pending = undefined
    this.interactive.dispose()
    this.linkedFiles.dispose()
  }
}
