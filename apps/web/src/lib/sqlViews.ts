import { sqlViewQuery, type Cell } from '@trame/domain'
import { PREVIEW_ROWS } from '@trame/execution-contract'
import type { Output } from './session'

// Vérifier le SQL de la cellule avant l'ajout du préambule des vues et des versions.
// Une écriture ou un script ne doit jamais être tronqué ni rejoué comme une vue.
export function canPreview(cell: Cell) {
  if (cell.type !== 'sql' || cell.engine !== 'duckdb') return false
  try {
    sqlViewQuery(cell.source)
    return true
  } catch {
    return false
  }
}

// DuckDB ouvre une nouvelle connexion par calcul. Recréer les vues dans l'ordre
// de leurs dépendances, une seule fois même si deux branches les partagent.
export function planViews(
  cell: Cell,
  active: ReadonlyMap<string, Cell>,
  results: Readonly<Record<string, Output>>,
) {
  const views: Cell[] = []
  const isView = (id: string) => active.get(id)?.view || results[id]?.view
  if (!cell.view && !cell.dependsOn.some(isView)) return { views, leaves: cell.dependsOn }
  if (cell.engine !== 'duckdb')
    throw new Error('Une vue DuckDB nécessite une requête DuckDB. Changez de moteur dans les réglages.')

  const visited = new Set<string>()
  const leaves: string[] = []
  function visit(id: string) {
    if (visited.has(id)) return
    visited.add(id)
    const dependency = active.get(id)!
    if (isView(id)) {
      dependency.dependsOn.forEach(visit)
      views.push(dependency.view ? dependency : { ...dependency, view: true })
    } else leaves.push(id)
  }
  cell.dependsOn.forEach(visit)
  if (cell.view) views.push(cell)
  return { views, leaves }
}

export function defineView(name: string, source: string) {
  // Les sauts de ligne ferment les éventuels commentaires en fin de requête.
  return 'CREATE TEMP VIEW "' + name.replaceAll('"', '""') + '" AS (\n' + sqlViewQuery(source) + '\n);\n'
}

export function selectView(name: string) {
  return 'SELECT * FROM "' + name.replaceAll('"', '""') + '"'
}

export function previewView(name: string) {
  return selectView(name) + ' LIMIT ' + PREVIEW_ROWS
}
