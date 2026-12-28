import { affectedCells, sqlMutation, type Cell, type Notebook } from '@trame/domain'
import { prepareExecution } from './executionPlan'
import type { Output } from './session'

// Un reçu décrit les entrées précises d’une écriture déjà validée.
// Recalculer une lecture qui l’a alimentée ne doit pas rejouer cette écriture.
// Recréer la table depuis sa source réactive en revanche tous ses auteurs.
export function affectedResults(
  live: Notebook,
  id: string,
  results: Record<string, Output>,
  change: 'calculation' | 'write',
) {
  return affectedCells(live, id, (cell) => {
    const output = results[cell.id]
    const receipt = output?.mutation
    if (receipt?.writerId !== cell.id || output.stale) return cell.dependsOn
    return change === 'write' ? [] : [receipt.tableId]
  })
}

// Lorsqu’un paramètre ou le texte d’une écriture change, une actualisation
// complète peut reconstruire la table et rejouer ses écritures dans l’ordre.
// Une branche isolée pourrait omettre d’autres écritures sur la même table.
export function modifiedWriteTarget(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
) {
  if (cell.type !== 'sql' || cell.engine !== 'duckdb') return
  const write = sqlMutation(cell.source)
  if (!write) return
  const table = cell.dependsOn.find((id) => cells.get(id)?.name === write.name)
  if (table && !results[table]?.stale && results[table]?.mutation?.tableId === table) return table
}

/** Une jointure peut également dépendre d’une branche qui ne lit pas la source.
 * Remonter uniquement ses entrées, sans étendre la sélection à leurs autres usages.
 * Garder les entrées déjà prêtes pour le contrôle du profil (Python et fichiers liés).
 */
export function prepareSourceRefresh(doc: Notebook, sourceId: string) {
  const source = doc.cells.find((cell) => cell.id === sourceId)
  if (source?.type !== 'data') throw new Error('Choisissez une source de données à actualiser.')
  if (source.disabled) throw new Error('Réactivez la source « ' + source.name + ' » avant de continuer.')
  const { live, plan } = prepareExecution(doc)
  const needed = new Set(affectedCells(live, sourceId))
  const inputs = new Map(live.cells.map((cell) => [cell.id, cell.dependsOn]))
  for (let i = plan.length - 1; i >= 0; i--) {
    const id = plan[i]
    if (!needed.has(id)) continue
    for (const input of inputs.get(id)!) needed.add(input)
  }
  return { live, plan: plan.filter((id) => needed.has(id)) }
}
