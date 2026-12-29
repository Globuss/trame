import type { TableSchema } from '../../execution-contract/src/tables'

export type LogicalType =
  | 'integer'
  | 'decimal'
  | 'number'
  | 'boolean'
  | 'text'
  | 'binary'
  | 'date'
  | 'time'
  | 'timestamp'
  | 'list'
  | 'object'
  | 'mixed'
  | 'unknown'

export type LogicalColumn = {
  name: string
  kind: LogicalType
  nativeType: string
  /** Contrat du résultat. L'absence de NULL dans l'aperçu ne prouve rien. */
  nullable: boolean | 'unknown'
}

function logicalType(type: string): LogicalType {
  if (/^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|U?INT(?:8|16|32|64))$/.test(type))
    return 'integer'
  if (/^DECIMAL\(\d+,\d+\)$/.test(type)) return 'decimal'
  if (/^(?:FLOAT(?:16|32|64)?|DOUBLE|NUMBER)$/.test(type)) return 'number'
  if (type === 'BOOLEAN' || type === 'BOOL') return 'boolean'
  if (['VARCHAR', 'STRING', 'UTF8', 'LARGEUTF8', 'ENUM', 'UUID'].includes(type)) return 'text'
  if (['BLOB', 'BINARY', 'LARGEBINARY', 'FIXEDSIZEBINARY'].includes(type)) return 'binary'
  if (type === 'DATE') return 'date'
  if (type === 'TIME' || type === 'TIME WITH TIME ZONE') return 'time'
  if (/^TIMESTAMP(?:_NS|_MS|_S| WITH TIME ZONE)?$/.test(type)) return 'timestamp'
  if (['LIST', 'ARRAY', 'FIXEDSIZELIST'].includes(type)) return 'list'
  if (['OBJECT', 'MAP', 'STRUCT', 'JSON'].includes(type)) return 'object'
  if (type === 'MIXED') return 'mixed'
  return 'unknown'
}

// Une lecture métier commune, indépendante des noms SQL et des valeurs sérialisées.
// Les types natifs restent la référence pour toute conversion ou création de table.
export function logicalColumns(schema: TableSchema): LogicalColumn[] {
  return schema.columns.map(({ name, type, nullable }) => ({
    name,
    kind: logicalType(type),
    nativeType: type,
    nullable: nullable ?? 'unknown',
  }))
}
