import type { RevisionRegistry } from '@trame/domain'

// Liste fermée de métadonnées. Ne déréférencer ni .value ni les descriptions de fonctions.
export function exportRegistry(registry: RevisionRegistry) {
  return JSON.stringify(
    registry
      .history()
      .map(({ cellId, revision, name, type, at, ms, interactive, bytes, available, inputs }) => ({
        cellId,
        revision,
        name,
        type,
        at,
        ms,
        interactive,
        bytes,
        available,
        inputs,
      })),
  )
}
