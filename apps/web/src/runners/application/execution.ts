import type { FunctionBinding, KernelInputs, KernelLanguage, KernelResult } from '@trame/kernels'

export type RunnerProfile = {
  id: string
  label: string
  version: string
  languages: KernelLanguage[]
  timeoutMs: number
  memoryMiB: number
  maxFileMiB: number
  cpus: number
}
export type Catalog = { available: boolean; enabled: boolean; profiles: RunnerProfile[] }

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
  language: KernelLanguage
  source: string
  inputs: KernelInputs
  files: Record<string, File>
}

export interface RunnerGateway {
  catalog(signal: AbortSignal): Promise<Catalog>
  execute(profile: RunnerProfile, request: Calculation, signal: AbortSignal): Promise<KernelResult>
}

export interface ProfileExecution extends ExecutionPort {
  readonly profile: RunnerProfile
}
export class IsolatedExecution implements ProfileExecution {
  private pending?: AbortController
  constructor(
    readonly profile: RunnerProfile,
    private readonly gateway: RunnerGateway,
  ) {}
  async run(
    language: KernelLanguage,
    source: string,
    inputs: KernelInputs,
    interactive = false,
    bindings?: FunctionBinding[],
    files: Record<string, File> = {},
  ) {
    if (this.pending) throw new Error('Un calcul isolé est déjà en cours.')
    if (interactive || bindings?.length)
      throw new Error(
        'Ce profil ne gère ni la session interactive ni les appels de fonctions entre langages.',
      )
    if (!this.profile.languages.includes(language))
      throw new Error('Moteur absent du profil Podman sélectionné (' + language + ').')
    const attachments = Object.values(files)
    if (attachments.length && language !== 'duckdb')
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
      const result = await this.gateway.execute(
        this.profile,
        { language, source, inputs, files },
        controller.signal,
      )
      controller.signal.throwIfAborted()
      return result
    } finally {
      if (this.pending === controller) this.pending = undefined
    }
  }
  dispose() {
    this.pending?.abort()
    this.pending = undefined
  }
}
