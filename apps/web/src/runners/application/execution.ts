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
}
export class IsolatedExecution implements ProfileExecution {
  private pending?: AbortController
  // Cache borné, privé au carnet et au profil. Aucun module dans les versions ou les exports.
  private readonly builds = new Map<string, string>()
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
      const ticket = language === 'rust' ? this.builds.get(source) : undefined
      const { ticket: compiled, ...result } = await this.gateway.execute(
        this.profile,
        { language, source, inputs, files, ...(ticket && { ticket }) },
        controller.signal,
      )
      controller.signal.throwIfAborted()
      if (language === 'rust' && compiled && source.length <= 256 * 1024) {
        this.builds.set(source, compiled)
        if (this.builds.size > 4) this.builds.delete(this.builds.keys().next().value!)
      }
      return result
    } finally {
      if (this.pending === controller) this.pending = undefined
    }
  }
  dispose() {
    this.builds.clear()
    this.pending?.abort()
    this.pending = undefined
  }
}
