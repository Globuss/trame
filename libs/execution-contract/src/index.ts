// DuckDB est un moteur de cellule SQL. Le document conserve le type « sql ».
export const cellLanguages = ['python', 'sql', 'javascript', 'typescript', 'rust'] as const
export const kernelLanguages = [...cellLanguages, 'duckdb'] as const
export type CellLanguage = (typeof cellLanguages)[number]
export type KernelLanguage = (typeof kernelLanguages)[number]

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
