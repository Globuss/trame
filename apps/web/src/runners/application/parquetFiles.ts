import type { Calculation, RunnerGateway, RunnerProfile } from './execution'

// Un jeu actif par carnet. Les noms SQL peuvent changer entre l'aperçu et le calcul.
// Comparer les objets File eux-mêmes, jamais le nom ou la taille.
export class ParquetFiles {
  private current?: { id: string; files: File[] }

  constructor(
    private readonly profile: RunnerProfile,
    private readonly gateway: RunnerGateway,
  ) {}

  async execute(request: Calculation, signal: AbortSignal): ReturnType<RunnerGateway['execute']> {
    const files = Object.values(request.files)
    const previous = this.current
    const reuse =
      previous &&
      files.length === previous.files.length &&
      files.every((file, i) => file === previous.files[i])
    if (previous && !reuse) this.dispose()
    const id = reuse ? previous.id : crypto.randomUUID()
    this.current = { id, files }
    try {
      return await this.gateway.execute(
        this.profile,
        {
          ...request,
          parquet: { id, action: reuse ? 'read' : 'store' },
        },
        signal,
      )
    } catch (error) {
      if (this.current?.id === id && !signal.aborted) {
        this.dispose()
        // 410 sur une lecture signifie qu'aucun moteur n'a été lancé. Une nouvelle
        // pièce est autorisée par le profil et reste celle du même objet File.
        if (reuse && error instanceof Error && 'status' in error && error.status === 410)
          return this.execute(request, signal)
      }
      throw error
    }
  }

  dispose() {
    const id = this.current?.id
    this.current = undefined
    if (!id) return
    void this.gateway
      .execute(
        this.profile,
        {
          language: 'duckdb',
          source: '',
          inputs: {},
          files: {},
          parquet: { id, action: 'close' },
        },
        AbortSignal.timeout(5000),
      )
      .catch(() => undefined)
  }
}
