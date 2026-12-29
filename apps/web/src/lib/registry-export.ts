import type { Revision, RevisionRegistry } from '@trame/domain'
import type { TableSchema } from '@trame/execution-contract'

// Un alias de colonne peut contenir une expression SQL ou une valeur littérale.
// Les détails des champs restent dans le registre de la session.
function schemaSummary(schema?: TableSchema) {
  if (!schema) return
  return {
    schemaFormat: schema.format,
    describedColumns: schema.columns.length,
    schemaTruncated: schema.truncated === true,
  }
}

function resourceSummary(resource: Revision['resource']) {
  if (!resource) return
  const { kind } = resource
  if (kind !== 'table') return { kind }
  const { storage, rows, previewRows, observedRows, schema } = resource
  return { kind, storage, rows, previewRows, observedRows, ...schemaSummary(schema) }
}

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
          resource,
          transfer,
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
          resource: resourceSummary(resource),
          transfer: transfer && {
            cellId: transfer.cellId,
            revision: transfer.revision,
            rows: transfer.rows,
            bytes: transfer.bytes,
            ...schemaSummary(transfer.schema),
          },
        }),
      ),
  )
}
