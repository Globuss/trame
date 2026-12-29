export * from './files'
export * from './functions'
export * from './identifiers'
export * from './instructions'
export * from './lake'
export * from './python'
export * from './rust'

// DuckDB est un moteur de cellule SQL. Le document conserve le type « sql ».
export const cellLanguages = ['python', 'sql', 'javascript', 'typescript', 'rust', 'r'] as const
export const kernelLanguages = [...cellLanguages, 'duckdb'] as const
export type CellLanguage = (typeof cellLanguages)[number]
export type KernelLanguage = (typeof kernelLanguages)[number]

export type KernelCapabilities = {
  interactive: boolean
  completion: boolean
  inspection: boolean
  parquet?: true
}

// Concerne uniquement la session vivante. Ces champs ne font pas partie du carnet.
export type KernelSessionRequest = {
  id: string
  action: 'open' | 'run' | 'close' | 'complete' | 'inspect'
  cursor?: number
}

export const KERNEL_IDLE_MS = 10 * 60_000
export function isSessionId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
  )
}
export const KERNEL_LIFETIME_MS = 30 * 60_000
export type ParquetRequest = { id: string; action: 'store' | 'read' | 'close' }

export function isKernelLanguage(value: unknown): value is KernelLanguage {
  return kernelLanguages.some((language) => language === value)
}

// Exiger un choix explicite de la cible à chaque ajout de moteur.
const browser: Record<KernelLanguage, boolean> = {
  python: true,
  sql: true,
  javascript: true,
  typescript: true,
  rust: false,
  r: false,
  duckdb: true,
}

export function supportsBrowser(language: KernelLanguage): boolean {
  return Object.hasOwn(browser, language) && browser[language]
}

// Limites en octets UTF-8, les fichiers annexes ont un budget séparé par profil.
export const MiB = 1024 * 1024
export const MAX_SOURCE = 2 * MiB
export const MAX_INPUTS = 8 * MiB
export const MAX_RESULT = 2 * MiB
export const MAX_LOG = 64 * 1024
export const MAX_METADATA = 12 * MiB
export const MAX_FILES = 8
// Le fichier Parquet temporaire ne fait jamais partie de la réponse HTTP.
export const MAX_RELATION_BYTES = 512 * MiB
export type RelationPlan = { name: string; source: string; inputs: Record<string, unknown> }

// Bornes de restitution DuckDB. Les requêtes qui relisent une vue gardent toutes ses lignes.
export const MAX_TABLE_ROWS = 10_000
export const PREVIEW_ROWS = 50

export function isDuckDbResult(value: unknown, truncated: unknown): boolean {
  if (!Array.isArray(value)) return false
  if (truncated === undefined) {
    if (value.length > MAX_TABLE_ROWS) return false
  } else if (truncated !== true || !value.length || value.length > PREVIEW_ROWS) return false
  return value.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
}
