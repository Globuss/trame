import { sqlTables, sqlViewQuery, type Cell } from '@trame/domain'
import { PREVIEW_ROWS, type LakeResult } from '@trame/execution-contract'
import type { Output } from '@/lib/session'
import { rewriteTables } from '@/lib/sqlHistory'
import { planViews } from '@/lib/sqlViews'

export interface TableReader {
  query(
    binding: string,
    identity: string,
    version?: number,
    sql?: string,
    alias?: string,
    signal?: AbortSignal,
  ): Promise<LakeResult>
}

export type TableRead = {
  source: Cell & { lakeId: string }
  version?: number
  sql?: string
}

export type TableSnapshot = {
  tableId: string
  version: number
  versions: number[]
  total: number
}

export function tableResult(tableId: string, result: LakeResult) {
  const { version, versions, total, rows, truncated } = result
  return { value: rows, stdout: '', truncated, lake: { tableId, version, versions, total } }
}

function versioned(cell: Cell): cell is Cell & { lakeId: string } {
  return cell.type === 'data' && !!cell.lakeId
}

// Le graphe original inclut les sources figées, retirées du graphe de recalcul.
// Ne jamais injecter les 50 lignes d’un aperçu dans un moteur de calcul.
export function planTableRead(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Readonly<Record<string, Output>>,
): TableRead | undefined {
  if (versioned(cell)) return { source: cell }
  if (
    !cell.dependsOn.some((id) => {
      const input = cells.get(id)!
      return input.lakeId || ((input.view || results[id]?.view) && results[id]?.lake)
    })
  )
    return
  if (cell.type !== 'sql' || cell.engine !== 'duckdb')
    throw new Error(
      'Interrogez la table versionnée dans une cellule SQL DuckDB. Les autres langages peuvent utiliser le résultat de cette requête.',
    )
  const { views, leaves } = planViews(cell, cells, results)
  const source = cells.get(leaves[0])
  if (!source || leaves.length !== 1 || !versioned(source))
    throw new Error(
      'Interrogez une seule table versionnée à la fois. Pour croiser des sources, utilisez leurs résultats SQL dans une autre cellule.',
    )

  // Un instantané par connexion. Les vues sont rejouées sur cet instantané
  // dans la même requête, sans écrire d’objet persistant dans le catalogue.
  const { id: sourceId, name: sourceName } = source
  const versions = new Set<number | undefined>()
  function statement(reader: Cell) {
    if (/^\s*(?:update|delete|insert)\b/i.test(reader.source))
      throw new Error(
        'Modifiez la table dans « Historique » puis « Remplacer une valeur ». Les cellules SQL sont en lecture seule sur les tables versionnées.',
      )
    const sql = sqlViewQuery(reader.source)
    const refs = sqlTables(sql)
    if (refs.length > 4096) throw new Error('La requête dépasse 4 096 références de table.')
    const direct = reader.dependsOn.includes(sourceId)
    const rewritten = rewriteTables(sql, refs, ({ name, revision }) => {
      if (!direct || name !== sourceName) {
        if (revision !== undefined)
          throw new Error('Seule la table versionnée accepte @v dans cette requête.')
        return
      }
      if (revision === 0) throw new Error('Choisissez une version à partir de @v1.')
      versions.add(revision)
      if (revision !== undefined) return '"' + name + '"'
    })
    if (direct && !refs.some((ref) => ref.name === sourceName))
      throw new Error('Utilisez FROM "' + sourceName + '" pour lire la table versionnée.')
    return rewritten
  }

  const definitions = views.map((view) => '"' + view.name + '" AS (\n' + statement(view) + '\n)')
  const query = cell.view ? 'SELECT * FROM "' + cell.name + '" LIMIT ' + PREVIEW_ROWS : statement(cell)
  if (versions.size !== 1)
    throw new Error(
      'Utilisez une seule version de la table par cellule. Créez une requête pour chaque version à comparer.',
    )
  const [fixed] = versions
  const snapshot = results[source.id]?.lake
  const version = fixed ?? (snapshot?.tableId === source.lakeId ? snapshot.version : undefined)
  if (!version) throw new Error('Actualisez la table versionnée avant de lancer ce calcul.')
  // La lecture courante est fixée dès le début du plan. Deux calculs d’un
  // même plan ne doivent pas mélanger deux versions en cas de correction.
  for (const view of views) {
    if (view.id === cell.id) continue
    const input = results[view.id]?.lake
    if (input?.tableId !== source.lakeId || input.version !== version)
      throw new Error('La version de la vue a changé. Relancez « ' + view.name + ' ».')
  }
  const sql = definitions.length
    ? 'WITH ' + definitions.join(',\n') + '\nSELECT * FROM (\n' + query + '\n)'
    : query
  if (sql.length > 16384)
    throw new Error('Requête et vues trop longues pour cette table (16 384 caractères maximum).')
  return { source, version, sql }
}
