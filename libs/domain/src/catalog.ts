import {
  isTableSchema,
  makeTableSchema,
  MAX_SCHEMA_COLUMNS,
  type TableColumn,
  type TableSchema,
} from '../../execution-contract/src/tables'
import { linkedFormat, type Cell } from './types'

export type TableResource = {
  kind: 'table'
  storage: 'inline' | 'view' | 'csv' | 'tsv' | 'parquet' | 'ducklake'
  /** Nombre exact, jamais extrapolé à partir de l’aperçu. */
  rows?: number
  previewRows?: number
  schema?: TableSchema
  observedRows?: number
}

export type Resource =
  | TableResource
  | { kind: 'array'; length: number }
  | { kind: 'scalar'; type: 'string' | 'boolean' | 'number' | 'null' }
  | { kind: 'object' }
  | { kind: 'write' }

type Row = Record<string, unknown>
export function isTable(value: unknown): value is Row[] {
  return (
    Array.isArray(value) &&
    value.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
  )
}

function observedType(value: unknown, previous = 'UNKNOWN') {
  if (value == null) return previous
  const type = Array.isArray(value) ? 'ARRAY' : (typeof value).toUpperCase()
  return previous === 'UNKNOWN' || previous === type ? type : 'MIXED'
}

// Garder un champ de plus pour que le contrat signale un préfixe incomplet.
// Ne jamais inspecter les objets imbriqués ni conserver de valeur d'exemple.
function observe(rows: Row[]) {
  const observedRows = Math.min(50, rows.length)
  const fields = new Map<string, string>()
  for (let index = 0; index < observedRows; index++) {
    const row = rows[index]
    for (const name in row) {
      if (!Object.hasOwn(row, name)) continue
      fields.set(name, observedType(row[name], fields.get(name)))
      if (fields.size > MAX_SCHEMA_COLUMNS) break
    }
    if (fields.size > MAX_SCHEMA_COLUMNS) return sample(fields, index + 1)
  }
  return sample(fields, observedRows)
}

function sample(fields: Map<string, string>, observedRows: number) {
  if (!fields.size) return {}
  return {
    schema: makeTableSchema(
      'json',
      Array.from(fields, ([name, type]) => ({ name, type })),
    ),
    observedRows,
  }
}

export function describeResource(
  cell: Cell,
  value: unknown,
  schema?: TableSchema,
  total?: number,
  emptySchema?: readonly TableColumn[],
): Resource {
  if (value === null) return { kind: 'scalar', type: 'null' }
  const type = typeof value
  if (type === 'string' || type === 'boolean' || type === 'number') return { kind: 'scalar', type }
  if (!Array.isArray(value)) return { kind: 'object' }
  if (!isTable(value) || (!value.length && !schema && cell.type !== 'data' && cell.type !== 'sql'))
    return { kind: 'array', length: value.length }

  const storage = cell.lakeId ? 'ducklake' : (linkedFormat(cell) ?? (cell.view ? 'view' : 'inline'))
  const table: TableResource = { kind: 'table', storage }
  if (storage === 'inline') table.rows = value.length
  else {
    table.previewRows = value.length
    if (
      storage === 'ducklake' &&
      total !== undefined &&
      Number.isSafeInteger(total) &&
      total >= value.length
    )
      table.rows = total
  }
  if (schema) {
    if (!isTableSchema(schema)) throw new Error('Schéma de résultat invalide.')
    table.schema = schema
  } else if (emptySchema?.length) {
    // Ces colonnes décrivent la conversion JSON de la table avant écriture.
    table.schema = makeTableSchema('json', emptySchema)
  } else Object.assign(table, observe(value))
  return table
}
