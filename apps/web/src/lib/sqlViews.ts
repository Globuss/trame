import { sqlViewQuery, type Cell } from '@trame/domain'

// DuckDB ouvre une nouvelle connexion par calcul. Recréer les vues dans l'ordre
// de leurs dépendances, une seule fois même si deux branches les partagent.
export function planViews(cell: Cell, active: ReadonlyMap<string, Cell>) {
  const views: Cell[] = []
  if (!cell.view && !cell.dependsOn.some((id) => active.get(id)?.view))
    return { views, leaves: cell.dependsOn }
  if (cell.engine !== 'duckdb')
    throw new Error('Une vue DuckDB nécessite une requête DuckDB. Changez de moteur dans les réglages.')

  const visited = new Set<string>()
  const leaves: string[] = []
  function visit(id: string) {
    if (visited.has(id)) return
    visited.add(id)
    const dependency = active.get(id)!
    if (dependency.view) {
      dependency.dependsOn.forEach(visit)
      views.push(dependency)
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

export function previewView(name: string) {
  return 'SELECT * FROM "' + name.replaceAll('"', '""') + '" LIMIT 50'
}
