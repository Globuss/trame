import {
  linkedFormat,
  sqlMutation,
  sqlMutationTarget,
  writableTable,
  type Cell,
  type Revision,
  type SqlMutation,
} from '@trame/domain'
import type { Output } from './session'

type Schema = NonNullable<Revision['emptySchema']>
type ColumnType = Schema[number]['type']

export type TableWrite = {
  target: Cell
  operation: SqlMutation['operation']
  schema: Schema
}

function mergeType(previous: ColumnType | undefined, value: unknown): ColumnType | undefined {
  if (value == null) return previous
  if (typeof value === 'string' && (!previous || previous === 'VARCHAR')) return 'VARCHAR'
  if (typeof value === 'boolean' && (!previous || previous === 'BOOLEAN')) return 'BOOLEAN'
  if (typeof value === 'number' && (!previous || previous === 'BIGINT' || previous === 'DOUBLE'))
    return previous === 'DOUBLE' || !Number.isInteger(value) ? 'DOUBLE' : 'BIGINT'
  throw new Error(
    'Pour modifier cette table, convertissez d’abord les colonnes mixtes ou imbriquées en colonnes simples.',
  )
}

// Le pont JSON perd les colonnes d'une liste vide. Reprendre les types scalaires
// injectés dans DuckDB pour pouvoir relire une table vidée ou la remplir à nouveau.
function schemaOf(output: Output): Schema {
  if (output.emptySchema) return output.emptySchema
  const columns = new Map<string, ColumnType | undefined>()
  if (!Array.isArray(output.value)) throw new Error('La cible SQL doit contenir un tableau.')
  for (const row of output.value) {
    if (!row || typeof row !== 'object' || Array.isArray(row))
      throw new Error('La cible SQL doit contenir un tableau de lignes.')
    for (const name of Object.keys(row)) columns.set(name, mergeType(columns.get(name), row[name]))
  }
  if (!columns.size)
    throw new Error('Cette table ne contient aucune colonne. Exécutez sa requête avec des données.')
  return Array.from(columns, ([name, type]) => ({ name, type: type ?? 'VARCHAR' }))
}

export function prepareWrite(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
): TableWrite | undefined {
  const ref = sqlMutationTarget(cell.source)
  if (!ref) return
  const target = cell.dependsOn.map((id) => cells.get(id)!).find((c) => c.name === ref.name)
  // Les tables locales d'une session SQLite restent sous le contrôle du noyau.
  if (!target && cell.engine !== 'duckdb' && ref.revision === undefined) return
  const write = sqlMutation(cell.source)!
  if (!target) throw new Error('Liez « ' + ref.name + ' » aux entrées de cette cellule SQL avec @.')
  if (target.view || results[target.id]?.view)
    throw new Error('Une vue DuckDB est en lecture seule. Modifiez son SELECT.')
  if (cell.engine !== 'duckdb')
    throw new Error('Sélectionnez DuckDB dans cette cellule SQL pour créer une version de la table.')
  if (linkedFormat(target))
    throw new Error(
      'Un fichier lié reste en lecture seule. Modifiez le résultat d’une requête DuckDB sur ce fichier.',
    )
  if (!writableTable(target))
    throw new Error('Choisissez une table SQL ou un tableau de données intégré au carnet.')
  const current = results[target.id]
  if (!current?.revision || current.stale || current.error)
    throw new Error('Relancez la table avant de la modifier.')
  return { target, operation: write.operation, schema: schemaOf(current) }
}

function quote(name: string) {
  return '"' + name.replaceAll('"', '""') + '"'
}

// Chaque exécution DuckDB possède sa propre connexion. La table temporaire
// masque la vue des entrées uniquement pendant cette instruction.
export function snapshotSql(source: string, write: TableWrite, alreadyEmpty: boolean) {
  const name = quote(write.target.name)
  const copy = alreadyEmpty ? '' : `CREATE TEMP TABLE ${name} AS SELECT * FROM ${name};\n`
  return `${copy}${source}\n;\nSELECT * FROM ${name};`
}

export function emptyTableSql(name: string, schema: Schema) {
  const columns = schema.map((c) => quote(c.name) + ' ' + c.type)
  return 'CREATE TEMP TABLE ' + quote(name) + ' (' + columns.join(', ') + ');\n'
}
