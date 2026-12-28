import { disabledSources, planExecution, type Cell, type Notebook } from '@trame/domain'
import { liveNotebook } from './sqlHistory'

// Les requêtes sur une version précise lisent le registre. Elles ne dépendent
// pas de l'état courant de la cellule qui a produit cette version.
export function executionBlocks(doc: Notebook): ReadonlyMap<string, Cell> {
  return doc.cells.some((cell) => cell.disabled) ? disabledSources(liveNotebook(doc)) : new Map()
}

export function prepareExecution(doc: Notebook, target?: string) {
  const live = liveNotebook(doc)
  const plan = planExecution(live, target)
  if (!doc.cells.some((cell) => cell.disabled)) return { live, plan }
  const blocked = disabledSources(live)
  if (target !== undefined) {
    const cause = blocked.get(target)
    if (cause) {
      if (target === cause.id) throw new Error('La cellule « ' + cause.name + ' » est désactivée.')
      throw new Error('Réactivez la cellule « ' + cause.name + ' » pour lancer ce calcul.')
    }
  }
  return { live, plan: plan.filter((id) => !blocked.has(id)) }
}

export function executionPlan(doc: Notebook, target?: string) {
  return prepareExecution(doc, target).plan
}
