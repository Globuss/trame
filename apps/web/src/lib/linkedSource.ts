import { linkedFormat, sqlMutationTarget, type Cell, type Notebook } from '@trame/domain'
import { versionedSources } from './sqlHistory'

// Un fichier lié est une relation DuckDB en lecture seule. Les autres usages
// attendent encore les lignes intégrées, une table modifiable ou son historique.
export function linkedFileBlocker(doc: Notebook, source: Cell) {
  if (source.type !== 'data' || linkedFormat(source)) return
  return doc.cells.find((cell) => {
    if (cell.type === 'quality' || !cell.dependsOn.includes(source.id)) return false
    return (
      cell.type !== 'sql' ||
      cell.engine !== 'duckdb' ||
      sqlMutationTarget(cell.source)?.name === source.name ||
      versionedSources(cell).some((ref) => ref.name === source.name && ref.revision !== undefined)
    )
  })
}
