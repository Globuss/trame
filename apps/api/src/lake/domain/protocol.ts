import { createHash } from 'node:crypto'
import {
  isLakeResult,
  isSessionId,
  isValidCellName,
  type LakeCommand,
  type LakeRequest,
  type LakeResult,
  MAX_LAKE_FILE,
  MAX_RESULT,
} from '@trame/execution-contract'
import { exact, record, reject } from '../../runners/domain/errors'

function version(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function text(value: unknown, length: number): value is string {
  return typeof value === 'string' && !value.includes('\0') && value.length <= length
}

// Une vue transmise à Python impose un instantané précis. La clé privée
// n'est ni l'identité publique du carnet, ni un nom de volume Podman.
export function parseLakeProjection(value: unknown, sql: string) {
  const { id, tableId, version: snapshot, alias } = exact(value, ['id', 'tableId', 'version', 'alias'])
  if (
    !isSessionId(id) ||
    tableId !==
      createHash('sha256')
        .update('trame:table:v1/' + id)
        .digest('hex') ||
    !version(snapshot) ||
    !isValidCellName(alias) ||
    !text(sql, 16384) ||
    !sql.trim()
  )
    reject('invalid')
  return { id, tableId, version: snapshot, alias, sql }
}

export type LakeProjection = ReturnType<typeof parseLakeProjection>

export function parseRequest(value: unknown, size: number): LakeRequest {
  const { id, action } = record(value)
  if (!isSessionId(id) || size < 0 || (action !== 'import' && size !== 0)) reject('invalid')
  if (action === 'remove') {
    exact(value, ['action', 'id'])
    return { id, action }
  }
  if (action === 'import') {
    const { format } = exact(value, ['action', 'id', 'format'])
    if (format !== 'csv' && format !== 'tsv' && format !== 'parquet') reject('invalid')
    if (size < (format === 'parquet' ? 8 : 1)) reject('invalid')
    if (size > MAX_LAKE_FILE) reject('limit')
    return { id, action, format }
  }
  if (action === 'read') {
    const { sql, alias, version: requested } = exact(value, ['action', 'id', 'version', 'sql', 'alias'])
    if (requested !== undefined && !version(requested)) reject('invalid')
    if (sql !== undefined && (!text(sql, 16384) || !sql.trim())) reject('invalid')
    if (alias !== undefined && (!sql || !isValidCellName(alias))) reject('invalid')
    return { id, action, version: requested, sql, alias }
  }
  if (action === 'replace') {
    const { operationId, expected, column, from, to } = exact(value, [
      'action',
      'id',
      'operationId',
      'expected',
      'column',
      'from',
      'to',
    ])
    if (
      !isSessionId(operationId) ||
      !version(expected) ||
      !text(column, 256) ||
      !column ||
      (from !== null && !text(from, 1024)) ||
      !text(to, 1024) ||
      from === to
    )
      reject('invalid')
    return { id, action, operationId, expected, column, from, to }
  }
  return reject('invalid')
}

export function lakeResult(bytes: Buffer, command: LakeCommand): LakeResult {
  if (bytes.length > MAX_RESULT) reject('limit')
  const result: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  if (!isLakeResult(result)) {
    const error = record(result).error
    if (error === 'conflict' || error === 'limit' || error === 'invalid') reject(error)
    if (error === 'query') reject('invalid')
    reject('failure')
  }
  const { version, versions, snapshots, total, columns, rows, changed, truncated, schema } = result
  if (command.action === 'read' && command.version && version !== command.version) reject('failure')
  if (command.action !== 'read' && version !== versions[0]) reject('failure')
  if ((command.action === 'replace') !== (changed !== undefined)) reject('failure')
  if (rows.length > 50 && !(command.action === 'read' && command.sql)) reject('failure')
  if (truncated && !(command.action === 'read' && command.alias && command.sql)) reject('failure')
  return {
    version,
    versions,
    ...(snapshots && { snapshots }),
    total,
    columns,
    rows,
    changed,
    ...(schema && { schema }),
    ...(truncated && { truncated }),
  }
}
