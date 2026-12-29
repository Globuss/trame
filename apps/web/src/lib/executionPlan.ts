import {
  disabledSources,
  linkedFormat,
  planExecution,
  type Cell,
  type Notebook,
  type RevisionRegistry,
} from '@trame/domain'
import type { Output } from './session'
import type { RelationPlan } from '@trame/execution-contract'
import { planTableProjection } from '@/lake/queries'
import { liveNotebook, prepareSql, type SqlHistory } from './sqlHistory'
import { selectView } from './sqlViews'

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

type SqlPlan = ReturnType<typeof prepareSql>
export type CalculationPlan = {
  cell: Cell
  sql?: SqlPlan
  relation?: { name: string; query: SqlPlan } | { projection: RelationPlan }
}

export function prepareCalculation(
  cell: Cell,
  live: Cell,
  cells: ReadonlyMap<string, Cell>,
  registry: RevisionRegistry,
  history: SqlHistory,
  results: Record<string, Output>,
  active: ReadonlyMap<string, Cell>,
  notebook: string,
): CalculationPlan {
  const compile = (query: Cell, current = query) =>
    prepareSql(query, current, cells, registry, history, results, active)
  if (cell.type === 'sql') {
    const sql = compile(cell, live)
    return { cell: sql.cell, sql }
  }
  if (cell.type !== 'python') return { cell }

  // Le type d'une variable Python ne change pas quand une requête grandit.
  // Une relation exige un choix explicite, même pour moins de 50 lignes.
  let view: Cell | undefined
  for (const id of cell.dependsOn) {
    const input = cells.get(id)!
    if (input.view) {
      if (view)
        throw new Error('Réunissez vos vues dans une seule vue DuckDB avant de la lier à Python.')
      view = input
    } else if (results[id]?.view) {
      throw new Error(
        'Pour lire la vue DuckDB complète dans Python, activez « Utiliser comme vue » dans les réglages de « ' +
          input.name +
          ' ».',
      )
    }
  }
  if (!view) return { cell }
  const { name, id } = view
  const direct = cell.dependsOn.filter((dep) => dep !== id)
  if (direct.some((dep) => linkedFormat(cells.get(dep))))
    throw new Error('Liez les fichiers à la vue DuckDB avant de la transmettre à Python.')

  // Comme tout lecteur SQL, seul ce SELECT reçoit les feuilles de la vue.
  // La publication conserve les liens du carnet, sans exposer ces feuilles à Python.
  const reader: Cell = {
    id: cell.id,
    name: cell.name,
    type: 'sql',
    engine: 'duckdb',
    dependsOn: [id],
    source: selectView(name),
  }
  const projection = planTableProjection(reader, cells, results, notebook)
  return {
    cell: { ...cell, dependsOn: direct },
    relation: projection ? { projection } : { name, query: compile(reader) },
  }
}
