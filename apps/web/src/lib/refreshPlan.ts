import { affectedCells, type Notebook } from '@trame/domain'
import { prepareExecution } from './executionPlan'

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
