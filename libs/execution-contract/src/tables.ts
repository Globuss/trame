import { isValidCellName } from './identifiers'

// Le fichier Parquet temporaire ne fait jamais partie de la réponse HTTP.
export const MAX_RELATION_BYTES = 512 * 1024 ** 2
export type LakeRevision = { tableId: string; version: number }
export type RelationPlan = {
  name: string
  source: string
  inputs: Record<string, unknown>
  /** Liaison de session publique. L'adaptateur HTTP résout seul la clé d'accès. */
  lake?: LakeRevision & { alias: string; binding: string }
}
export type TableColumn = {
  name: string
  type: string
  /** Propriété déclarée par le format de sortie, jamais déduite des valeurs. */
  nullable?: boolean
}
export type TableSchema = {
  format: 'duckdb' | 'arrow' | 'json'
  columns: TableColumn[]
  /** Des colonnes manquent dans la description, indépendamment du nombre de lignes affichées. */
  truncated?: true
}
export type TableTransfer = {
  name: string
  rows: number
  bytes: number
  schema: TableSchema
  lake?: LakeRevision
}
export const MAX_SCHEMA_COLUMNS = 128
const maxBytes = 32 * 1024
const encoder = new TextEncoder()

function validColumn({ name, type }: TableColumn) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 256 &&
    encoder.encode(name).byteLength <= 256 &&
    !Array.from(name).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) &&
    typeof type === 'string' &&
    type.length <= 64 &&
    /^[A-Z][A-Z0-9_ (),]*$/.test(type)
  )
}

// Le préfixe reste dans l'ordre des champs du moteur, y compris si un nom
// numérique change de place lors de la conversion d'une ligne en objet JS.
export function makeTableSchema(
  format: TableSchema['format'],
  fields: Iterable<TableColumn>,
): TableSchema {
  const columns: TableColumn[] = []
  const names = new Set<string>()
  let bytes = 64
  for (const { name, type, nullable } of fields) {
    const column = { name, type, ...(typeof nullable === 'boolean' && { nullable }) }
    if (columns.length === MAX_SCHEMA_COLUMNS || names.has(name) || !validColumn(column))
      return { format, columns, truncated: true }
    bytes += encoder.encode(JSON.stringify(column)).byteLength + 1
    if (bytes > maxBytes) return { format, columns, truncated: true }
    columns.push(column)
    names.add(name)
  }
  return columns.length ? { format, columns } : { format, columns, truncated: true }
}

function object(raw: unknown): raw is Record<string, unknown> {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw)
}

export function isTableSchema(raw: unknown): raw is TableSchema {
  if (!object(raw)) return false
  const { format, columns, truncated } = raw
  if (
    (format !== 'duckdb' && format !== 'arrow' && format !== 'json') ||
    (truncated !== undefined && truncated !== true) ||
    Object.keys(raw).length !== (truncated ? 3 : 2) ||
    !Array.isArray(columns) ||
    columns.length > MAX_SCHEMA_COLUMNS ||
    (!columns.length && !truncated)
  )
    return false
  const names = new Set<string>()
  for (const column of columns) {
    if (
      !object(column) ||
      Object.keys(column).length !== (column.nullable === undefined ? 2 : 3) ||
      (column.nullable !== undefined && typeof column.nullable !== 'boolean') ||
      typeof column.name !== 'string' ||
      typeof column.type !== 'string' ||
      !validColumn({ name: column.name, type: column.type }) ||
      names.has(column.name)
    )
      return false
    names.add(column.name)
  }
  return encoder.encode(JSON.stringify(raw)).byteLength <= maxBytes
}

export function matchesTableSchema(schema: TableSchema, rows: unknown) {
  if (!Array.isArray(rows)) return false
  if (!rows.length) return true
  if (!object(rows[0])) return false
  const keys = Object.keys(rows[0])
  if (
    (!schema.truncated && keys.length !== schema.columns.length) ||
    !schema.columns.every(({ name }) => Object.hasOwn(rows[0], name))
  )
    return false
  return rows.every(
    (row) =>
      object(row) &&
      Object.keys(row).length === keys.length &&
      keys.every((key) => Object.hasOwn(row, key)),
  )
}

export function isLakeRevision(raw: unknown): raw is LakeRevision {
  return (
    object(raw) &&
    Object.keys(raw).length === 2 &&
    typeof raw.tableId === 'string' &&
    /^[a-f0-9]{64}$/.test(raw.tableId) &&
    typeof raw.version === 'number' &&
    Number.isSafeInteger(raw.version) &&
    raw.version > 0
  )
}

export function isTableTransfer(raw: unknown): raw is TableTransfer {
  if (!object(raw)) return false
  const { name, rows, bytes, schema, lake } = raw
  if (
    Object.keys(raw).length !== (lake === undefined ? 4 : 5) ||
    (lake !== undefined && !isLakeRevision(lake))
  )
    return false
  return (
    isValidCellName(name) &&
    typeof rows === 'number' &&
    Number.isSafeInteger(rows) &&
    rows >= 0 &&
    typeof bytes === 'number' &&
    Number.isSafeInteger(bytes) &&
    bytes >= 12 &&
    bytes <= MAX_RELATION_BYTES &&
    isTableSchema(schema) &&
    schema.format === 'duckdb'
  )
}
