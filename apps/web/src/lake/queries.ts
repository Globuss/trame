import { type Cell, parseParameter, sqlTables, sqlViewQuery } from '@trame/domain'
import { type LakeResult, PREVIEW_ROWS, type RelationPlan } from '@trame/execution-contract'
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
  previousVersion?: number
  versions: number[]
  snapshots?: LakeResult['snapshots']
  total: number
}

export function tableResult(tableId: string, result: LakeResult) {
  const { version, versions, snapshots, total, rows, truncated, schema } = result
  return {
    value: rows,
    stdout: '',
    truncated,
    ...(schema && { schema }),
    lake: { tableId, version, versions, snapshots, total },
  }
}

function versioned(cell: Cell): cell is Cell & { lakeId: string } {
  return cell.type === 'data' && !!cell.lakeId
}

function checkSize(length: number) {
  if (length > 16384)
    throw new Error(
      'Requête, vues et paramètres trop longs pour cette table (16 384 caractères maximum).',
    )
}

// Comme dans le noyau DuckDB du navigateur, un paramètre est une table
// d’une seule ligne, avec une colonne value. Seul le scalaire publié part.
function scalar(input: Cell, result?: Output) {
  const { value } = parseParameter(input.source)
  if (!result || result.error || result.stale || result.value !== value)
    throw new Error('Actualisez le paramètre « ' + input.name + ' » avant de lancer ce calcul.')
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  if (typeof value === 'number') {
    if (Number.isInteger(value) && !Number.isSafeInteger(value))
      throw new Error(
        'Nombre hors plage dans « ' + input.name + ' ». Fournissez les grands entiers en texte.',
      )
    return "CAST('" + value + "' AS " + (Number.isInteger(value) ? 'BIGINT' : 'DOUBLE') + ')'
  }
  // Aucun octet du texte ne devient de la syntaxe SQL, même pour les
  // apostrophes, retours à la ligne et caractères nuls. Taille bornée à 4 000.
  if (/[\ud800-\udfff]/u.test(value))
    throw new Error('Texte Unicode invalide dans « ' + input.name + ' ».')
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(value)))
  return "decode(from_base64('" + encoded + "'))"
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
  const inputs = leaves.map((id) => cells.get(id)!)
  const tables = inputs.filter((input) => input.type !== 'parameter')
  const [source] = tables
  if (tables.length !== 1 || !versioned(source))
    throw new Error(
      'Interrogez une seule table versionnée à la fois. Pour croiser des sources, utilisez leurs résultats SQL dans une autre cellule.',
    )

  // Un instantané par connexion. Les vues sont rejouées sur cet instantané
  // dans la même requête, sans écrire d’objet persistant dans le catalogue.
  const { id: sourceId, name: sourceName } = source
  const versions = new Set<number | undefined>()
  const parameters = new Map(
    inputs.filter((input) => input.type === 'parameter').map((input) => [input.name, input]),
  )
  const definitions: string[] = []
  let length = 0
  function define(name: string, sql: string) {
    const definition = '"' + name.replaceAll('"', '""') + '" AS (' + sql + ')'
    length += definition.length
    checkSize(length)
    definitions.push(definition)
  }

  function statement(reader: Cell) {
    if (/^\s*(?:update|delete|insert)\b/i.test(reader.source))
      throw new Error(
        'Modifiez la table dans « Historique des données » puis « Remplacer une valeur ». Les cellules SQL sont en lecture seule sur les tables versionnées.',
      )
    const sql = sqlViewQuery(reader.source)
    const refs = sqlTables(sql)
    if (refs.length > 4096) throw new Error('La requête dépasse 4 096 références de table.')
    const direct = reader.dependsOn.includes(sourceId)
    const rewritten = rewriteTables(sql, refs, ({ name, revision }) => {
      if (!direct || name !== sourceName) {
        if (revision !== undefined)
          throw new Error('Seule la table versionnée accepte @v dans cette requête.')
        const parameter = parameters.get(name)
        if (parameter && reader.dependsOn.includes(parameter.id)) {
          define(name, 'SELECT ' + scalar(parameter, results[parameter.id]) + ' AS value')
          parameters.delete(name)
        }
        return
      }
      if (revision === 0) throw new Error('Choisissez une version à partir de @v1.')
      versions.add(revision)
      // Le runner expose l'instantané dans le schéma main. Une CTE homonyme
      // peut masquer le nom simple, même entre guillemets. La qualification
      // préserve aussi les références ventes.colonne et les alias de l'auteur.
      if (revision !== undefined) return 'main."' + name + '"'
    })
    if (direct && !refs.some((ref) => ref.name === sourceName))
      throw new Error('Utilisez FROM "' + sourceName + '" pour lire la table versionnée.')
    return rewritten
  }

  for (const view of views) define(view.name, '\n' + statement(view) + '\n')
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
  checkSize(sql.length)
  return { source, version, sql }
}

// Le lecteur est une requête sur la vue, jamais la requête d'aperçu de la vue.
// Les paramètres sont déjà intégrés aux CTE du plan DuckLake.
export function planTableProjection(
  reader: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Readonly<Record<string, Output>>,
  notebook: string,
): RelationPlan | undefined {
  const plan = planTableRead(reader, cells, results)
  if (!plan) return
  const { source, version, sql } = plan
  if (!sql || !version) throw new Error('Actualisez la vue avant de la transmettre à Python.')
  return {
    name: cells.get(reader.dependsOn[0])!.name,
    source: sql,
    inputs: {},
    lake: {
      binding: notebook + '/' + source.id,
      tableId: source.lakeId,
      alias: source.name,
      version,
    },
  }
}
