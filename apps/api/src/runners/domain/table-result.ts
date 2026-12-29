import {
  isDuckDbResult,
  isTableSchema,
  matchesTableSchema,
  MAX_LOG,
  type LakeRevision,
  type TableTransfer,
} from '@trame/execution-contract'
import { exact, reject } from './errors'

export function readDuckDbTable(data: unknown) {
  const { value, stdout, truncated, schema } = exact(data, ['stdout', 'value', 'truncated', 'schema'])
  if (typeof stdout !== 'string' || !isDuckDbResult(value, truncated)) reject('failure')
  if (
    schema !== undefined &&
    (!isTableSchema(schema) || schema.format !== 'duckdb' || !matchesTableSchema(schema, value))
  )
    reject('failure')
  return {
    value,
    stdout,
    ...(truncated === true && { truncated: true as const }),
    ...(schema && { schema }),
  }
}

// Le producteur SQL peut déclarer une forme de table et un nombre de lignes.
// Les premières images de transfert renvoyaient uniquement un acquittement vide.
export function readExportReceipt(
  bytes: Buffer,
  lake?: LakeRevision,
): Pick<TableTransfer, 'schema' | 'rows' | 'lake'> | undefined {
  if (bytes.length > MAX_LOG) reject('relation')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const { value, stdout, schema, rows, version } = exact(JSON.parse(text), [
    'value',
    'stdout',
    'schema',
    'rows',
    'version',
  ])
  if (value !== null || stdout !== '' || version !== lake?.version) reject('relation')
  if (!lake && schema === undefined && rows === undefined) return
  if (
    !isTableSchema(schema) ||
    schema.format !== 'duckdb' ||
    typeof rows !== 'number' ||
    !Number.isSafeInteger(rows) ||
    rows < 0
  )
    reject('relation')
  // Ne recopier que les deux champs publics. Le plan du producteur
  // contient aussi la clé d'accès et le texte du SELECT.
  return { schema, rows, ...(lake && { lake: { tableId: lake.tableId, version: lake.version } }) }
}
