/** Formes persistées, publiées et résolues. Seule la référence est sauvegardée dans le carnet. */
export type FunctionReference = { cellId: string; name: string; alias: string }
export type PublishedFunction = {
  name: string
  signature: string
  documentation: string
  params?: string[]
  returns?: string
}
export type ResolvedFunction = FunctionReference & {
  language: 'python' | 'rust'
  revision: number
  source: string
  /** Identité éphémère de la définition dans le kernel, hors du document et du registre. */
  publication?: string
}

export const MAX_BINDINGS = 64
const kinds = ['null', 'boolean', 'number', 'string', 'array', 'object'] as const
export type ValueKind = (typeof kinds)[number]

/** Un compteur par alias et les types du dernier appel réussi, jamais les valeurs. */
export type CallSummary = {
  alias: string
  count: number
  arguments: (ValueKind | 'more')[]
  result: ValueKind
}

function validKind(kind: unknown): kind is ValueKind {
  return kinds.some((value) => value === kind)
}

// Contrat fermé aux deux frontières de transport. Même la liste vide exige une liaison.
export function isCallReport(raw: unknown, aliases: ReadonlySet<string>): raw is CallSummary[] {
  if (!aliases.size || !Array.isArray(raw) || raw.length > Math.min(aliases.size, MAX_BINDINGS))
    return false
  const seen = new Set<string>()
  for (const item of raw) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).length !== 4 ||
      !aliases.has(item.alias) ||
      seen.has(item.alias) ||
      !Number.isSafeInteger(item.count) ||
      item.count < 1 ||
      !validKind(item.result) ||
      !Array.isArray(item.arguments) ||
      item.arguments.length > 17 ||
      !item.arguments.every((kind: unknown, i: number) => (i === 16 ? kind === 'more' : validKind(kind)))
    )
      return false
    seen.add(item.alias)
  }
  return true
}
