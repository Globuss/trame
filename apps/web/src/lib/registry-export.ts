import type { RevisionRegistry } from '@trame/domain'

// Liste fermée de métadonnées. Ne déréférencer ni .value ni les descriptions de fonctions.
export function exportRegistry(registry: RevisionRegistry) {
  return JSON.stringify(
    registry
      .history()
      .map(
        ({
          cellId,
          revision,
          name,
          type,
          engine,
          view,
          parquet,
          delimited,
          at,
          ms,
          interactive,
          runner,
          bytes,
          available,
          mutation,
          lake,
          inputs,
        }) => ({
          cellId,
          revision,
          name,
          type,
          engine,
          view,
          parquet,
          delimited,
          at,
          ms,
          interactive,
          runner,
          bytes,
          available,
          mutation,
          lake,
          inputs,
        }),
      ),
  )
}
