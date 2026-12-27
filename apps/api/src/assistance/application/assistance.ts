import {
  AssistanceError,
  asSuggestion,
  parseSuggestion,
  type Provider,
  type SuggestionRequest,
} from '../domain/suggestion'

export interface TextGenerator {
  readonly model: string
  generate(request: SuggestionRequest, signal: AbortSignal): Promise<unknown>
}
export type Generators = Partial<Record<Provider, TextGenerator>>

export class Assistance {
  private active = 0

  constructor(
    private readonly generators: Generators,
    private readonly timeoutMs = 60_000,
  ) {}

  capabilities() {
    const models: Partial<Record<Provider, string>> = {}
    for (const id of ['ollama', 'openrouter'] as const) {
      if (this.generators[id]) models[id] = this.generators[id].model
    }
    return { providers: Object.keys(models), models }
  }

  async suggest(input: unknown) {
    const request = parseSuggestion(input)
    const generator = this.generators[request.provider]
    if (!generator) throw new AssistanceError('disabled')
    if (this.active >= 2) throw new AssistanceError('busy')
    const signal = AbortSignal.timeout(this.timeoutMs)
    this.active++
    try {
      const answer = await generator.generate(request, signal)
      signal.throwIfAborted()
      return asSuggestion(answer, request)
    } catch (error) {
      if (signal.aborted) throw new AssistanceError('timeout')
      if (error instanceof AssistanceError) throw error
      // Ne pas exposer les diagnostics d'un fournisseur, qui peuvent citer la requête.
      throw new AssistanceError('unavailable')
    } finally {
      this.active--
    }
  }
}
