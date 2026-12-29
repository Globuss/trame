import type { LinkedFileFormat } from './files'

export type LakeChange = {
  expected: number
  operationId: string
  column: string
  from: string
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
export type LakeResult = {
  version: number
  versions: number[]
  total: number
  columns: string[]
  rows: Record<string, unknown>[]
  changed?: number
  truncated?: true
}

function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0
}

export function isLakeResult(data: unknown): data is LakeResult {
  if (!data || typeof data !== 'object') return false
  const { version, versions, total, columns, rows, changed, truncated } = data as Partial<LakeResult>
  return (
    positive(version) &&
    Array.isArray(versions) &&
    versions.length <= 100 &&
    versions.includes(version) &&
    versions.every((n, i) => positive(n) && (!i || n < versions[i - 1])) &&
    (total === 0 || positive(total)) &&
    (changed === undefined || changed === 0 || (positive(changed) && changed <= total)) &&
    Array.isArray(columns) &&
    columns.length > 0 &&
    columns.every((name) => typeof name === 'string') &&
    Array.isArray(rows) &&
    rows.length <= 1000 &&
    (truncated === undefined ||
      (truncated === true && changed === undefined && rows.length > 0 && rows.length <= 50)) &&
    rows.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
  )
}
