import type { Cell } from '@trame/domain'
import { isKernelLanguage, supportsBrowser, type KernelLanguage } from '@trame/execution-contract'
import type { RunnerProfile } from './execution'

export const labels: Record<KernelLanguage, string> = {
  python: 'Python',
  rust: 'Rust',
  sql: 'SQLite',
  duckdb: 'DuckDB',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
}

function engine(cell: Cell) {
  if (cell.parquet || cell.engine === 'duckdb') return 'duckdb'
  return isKernelLanguage(cell.type) ? cell.type : undefined
}

export function missingKernel(cell: Cell, profile?: RunnerProfile) {
  const language = engine(cell)
  if (!language) return
  const supported = profile ? profile.languages.includes(language) : supportsBrowser(language)
  return supported ? undefined : language
}

export function compatibleProfile(cells: Cell[], profiles: RunnerProfile[]) {
  if (cells.some((c) => c.bindings?.length)) return
  return profiles.find((p) => cells.every((c) => !missingKernel(c, p)))
}

export function checkProfile(cell: Cell, profile?: RunnerProfile) {
  if (profile && cell.bindings?.length)
    throw new Error(
      'Les appels de fonctions entre langages nécessitent le navigateur. Vérifiez « ' +
        cell.name +
        ' ».',
    )
  const missing = missingKernel(cell, profile)
  if (!missing) return
  if (!profile)
    throw new Error(
      'Choisissez un environnement Podman avec ' +
        labels[missing] +
        ' pour exécuter « ' +
        cell.name +
        ' ».',
    )
  throw new Error(
    'Le profil « ' +
      profile.label +
      ' » ne propose pas le moteur ' +
      missing +
      ' requis par « ' +
      cell.name +
      ' ».',
  )
}
