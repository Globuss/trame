import type { KernelLanguage, LivePythonBinding, PythonSessionLink } from '@trame/execution-contract'
import type { Calculation, RunnerGateway, RunnerProfile } from './execution'

// Une erreur de la cellule, contrairement à un échec d'ouverture, laisse le noyau vivant.
export class KernelCellError extends Error {}

export class InteractiveKernels {
  private readonly ids = new Map<KernelLanguage, string>()
  private help?: Promise<unknown>

  constructor(
    private readonly profile: RunnerProfile,
    private readonly gateway: RunnerGateway,
  ) {}

  async link(bindings: LivePythonBinding[], signal: AbortSignal): Promise<PythonSessionLink> {
    if (this.help) await this.help
    signal.throwIfAborted()
    const id = this.ids.get('python')
    if (!id || !this.profile.pythonSessionFunctions)
      throw new Error('La session Python est fermée. Utilisez « Tout exécuter » en mode interactif.')
    return { id, bindings }
  }

  async run(request: Calculation, signal: AbortSignal) {
    const { language } = request
    if (!this.profile.capabilities?.[language]?.interactive)
      throw new Error('Ce moteur ne propose pas de session interactive.')
    // Couper une requête d'aide en cours pourrait arrêter le noyau et perdre ses variables.
    if (this.help) await this.help
    signal.throwIfAborted()
    const active = this.ids.get(language)
    const id = active ?? crypto.randomUUID()
    const publication =
      language === 'python' && this.profile.pythonSessionFunctions ? crypto.randomUUID() : undefined
    this.ids.set(language, id)
    try {
      const { value, stdout, functions } = await this.gateway.execute(
        this.profile,
        {
          ...request,
          ...(publication && { publication }),
          session: { id, action: active ? 'run' : 'open' },
        },
        signal,
      )
      signal.throwIfAborted()
      return {
        value,
        stdout,
        ...(functions && { functions }),
        ...(functions?.length && publication && { publication }),
      }
    } catch (error) {
      // Ne jamais recommencer une cellule ou redémarrer un noyau expiré en silence.
      if (!active && !(error instanceof KernelCellError) && this.ids.get(language) === id)
        this.ids.delete(language)
      throw error
    }
  }

  async query(language: KernelLanguage, action: 'complete' | 'inspect', source: string, cursor: number) {
    const id = this.ids.get(language)
    const ability = action === 'complete' ? 'completion' : 'inspection'
    if (!id || this.help || !this.profile.capabilities?.[language]?.[ability]) return
    const pending = this.gateway
      .execute(
        this.profile,
        { language, source, inputs: {}, files: {}, session: { id, action, cursor } },
        AbortSignal.timeout(this.profile.timeoutMs),
      )
      .then(({ value }) => (this.ids.get(language) === id ? value : undefined))
      .catch(() => undefined)
    this.help = pending
    try {
      return await pending
    } finally {
      if (this.help === pending) this.help = undefined
    }
  }

  dispose() {
    this.help = undefined
    for (const [language, id] of this.ids) {
      void this.gateway
        .execute(
          this.profile,
          { language, source: '', inputs: {}, files: {}, session: { id, action: 'close' } },
          AbortSignal.timeout(5_000),
        )
        .catch(() => undefined)
    }
    this.ids.clear()
  }
}
