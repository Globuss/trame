import type { Resource } from './catalog'

// Liste fermée des types qu'on sait recréer exactement. Un libellé de
// catalogue, même validé pour l'affichage, ne doit jamais devenir du SQL.
const arrowTypes = {
  INT8: 'TINYINT',
  INT16: 'SMALLINT',
  INT32: 'INTEGER',
  INT64: 'BIGINT',
  UINT8: 'UTINYINT',
  UINT16: 'USMALLINT',
  UINT32: 'UINTEGER',
  UINT64: 'UBIGINT',
  FLOAT32: 'FLOAT',
  FLOAT64: 'DOUBLE',
  BOOL: 'BOOLEAN',
  UTF8: 'VARCHAR',
  DATE: 'DATE',
} as const
const scalarTypes = Object.values(arrowTypes)
type Scalar = (typeof scalarTypes)[number]
type ColumnType = Scalar | `DECIMAL(${number},${number})`
export type EmptySchema = readonly { name: string; type: ColumnType }[]

function scalarType(label: string, arrow = false): ColumnType | undefined {
  const match = /^DECIMAL\(([1-9]\d?),(0|[1-9]\d?)\)$/.exec(label)
  if (match) {
    const precision = Number(match[1]),
      scale = Number(match[2])
    if (precision <= 38 && scale <= precision) return `DECIMAL(${precision},${scale})`
    return
  }
  if (arrow)
    return Object.hasOwn(arrowTypes, label) ? arrowTypes[label as keyof typeof arrowTypes] : undefined
  return scalarTypes.find((type) => type === label)
}

export function emptyTableSchema(columns: EmptySchema): EmptySchema {
  return columns.map(({ name, type }) => {
    const safe = scalarType(type)
    if (typeof name !== 'string' || !name || name.includes('\0') || !safe)
      throw new Error('Colonne invalide dans le schéma de la table vide.')
    return { name, type: safe }
  })
}

export function reusableEmptySchema(resource: Resource): EmptySchema | undefined {
  if (resource.kind !== 'table' || resource.storage !== 'inline' || resource.rows !== 0) return
  const { schema } = resource
  if (!schema || schema.truncated || schema.format === 'json') return
  const columns = []
  for (const field of schema.columns) {
    const type = scalarType(field.type, schema.format === 'arrow')
    if (!type) return
    columns.push({ name: field.name, type })
  }
  return columns
}
