import { kernelLanguages } from '@trame/execution-contract'

export type Provider = 'ollama' | 'openrouter'
const languages = [...kernelLanguages, 'markdown'] as const
export type SuggestionRequest = {
  provider: Provider
  instruction: string
} & ({ kind: 'cell'; language: (typeof languages)[number]; source?: string } | { kind: 'notebook' })

export class AssistanceError extends Error {
  constructor(
    readonly reason: 'invalid' | 'disabled' | 'localOnly' | 'unavailable' | 'timeout' | 'busy',
  ) {
    super(reason)
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Le mode carnet n’accepte que la consigne. Aucun contexte du carnet ouvert. */
export function parseSuggestion(body: unknown): SuggestionRequest {
  if (!isRecord(body)) throw new AssistanceError('invalid')
  const { provider, instruction, language, source } = body
  if (
    (provider !== 'ollama' && provider !== 'openrouter') ||
    typeof instruction !== 'string' ||
    instruction.length > 4_000 ||
    !instruction.trim()
  )
    throw new AssistanceError('invalid')
  if (body.kind === 'notebook') {
    if (Object.keys(body).some((k) => !['provider', 'instruction', 'kind'].includes(k))) {
      throw new AssistanceError('invalid')
    }
    return { kind: 'notebook', provider, instruction: instruction.trim() }
  }
  const selected = languages.find((l) => l === language)
  if (
    Object.keys(body).some((k) => !['provider', 'instruction', 'language', 'source'].includes(k)) ||
    !selected ||
    (source !== undefined && (typeof source !== 'string' || source.length > 24_000))
  ) {
    throw new AssistanceError('invalid')
  }
  return { kind: 'cell', provider, instruction: instruction.trim(), language: selected, source }
}

export function asSuggestion(value: unknown, request: SuggestionRequest): { source: string } {
  if (typeof value !== 'string' || value.length > 24_000) throw new AssistanceError('unavailable')
  // Ne pas retirer les exemples de code d'un bloc Markdown.
  const fenced =
    (request.kind === 'notebook' || request.language !== 'markdown') &&
    /^\s*```\w*\s*?\r?\n([\s\S]*?)\r?\n```\s*$/.exec(value)
  const source = fenced ? fenced[1] : value
  if (!source.trim()) throw new AssistanceError('unavailable')
  return { source }
}
