import { isTableSchema, matchesTableSchema, type TableSchema } from './tables'
import type { LinkedFileFormat } from './files'

export type LakeChange = {
  expected: number
  operationId: string
  column: string
  from: string | null
  to: string
}

export type LakeCommand =
  | { action: 'import'; format: LinkedFileFormat }
  | { action: 'read'; version?: number; sql?: string; alias?: string }
  | ({ action: 'replace' } & LakeChange)

// La clé d'accès n'est jamais transmise au moteur ni intégrée au document.
export type LakeRequest = { id: string } & (LakeCommand | { action: 'remove' })
export const MAX_LAKE_FILE = 512 * 1024 ** 2
export const MAX_LAKE_HEADER = 128 * 1024
export type LakeSnapshot = {
  version: number
  at: string
  changed?: number
}
export type LakeResult = {
  version: number
  versions: number[]
  snapshots?: LakeSnapshot[]
  total: number
  columns: string[]
  schema?: TableSchema
  rows: Record<string, unknown>[]
  changed?: number
  truncated?: true
}

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0
}

// Une fiche publique par version, dans le même ordre. Le reçu privé d’une
// correction (dont l’identifiant d’opération) ne doit jamais y apparaître.
function isSnapshot(entry: unknown, version: number) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
  const { version: n, at, changed } = entry as Partial<LakeSnapshot>
  return (
    n === version &&
    typeof at === 'string' &&
    at.length === 24 &&
    Number.isFinite(Date.parse(at)) &&
    new Date(at).toISOString() === at &&
    (changed === undefined || positive(changed)) &&
    Object.keys(entry).every((key) => key === 'version' || key === 'at' || key === 'changed')
  )
}

export function isLakeResult(data: unknown): data is LakeResult {
  if (!data || typeof data !== 'object') return false
  const { version, versions, snapshots, total, columns, rows, changed, truncated, schema } =
    data as Partial<LakeResult>
  return (
    positive(version) &&
    Array.isArray(versions) &&
    versions.length <= 100 &&
    versions.includes(version) &&
    versions.every((n, i) => positive(n) && (!i || n < versions[i - 1])) &&
    (snapshots === undefined ||
      (Array.isArray(snapshots) &&
        snapshots.length === versions.length &&
        snapshots.every((item, i) => isSnapshot(item, versions[i])))) &&
    (total === 0 || positive(total)) &&
    (changed === undefined || changed === 0 || (positive(changed) && changed <= total)) &&
    Array.isArray(columns) &&
    columns.length > 0 &&
    columns.every((name) => typeof name === 'string') &&
    Array.isArray(rows) &&
    rows.length <= 1000 &&
    (schema === undefined ||
      (isTableSchema(schema) && schema.format === 'duckdb' && matchesTableSchema(schema, rows))) &&
    (truncated === undefined ||
      (truncated === true && changed === undefined && rows.length > 0 && rows.length <= 50)) &&
    rows.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
  )
}
