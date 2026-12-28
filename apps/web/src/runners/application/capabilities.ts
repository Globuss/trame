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

export function compatibleProfiles(cells: Cell[], profiles: RunnerProfile[]) {
  if (cells.some((cell) => cell.bindings?.length)) return []
  const needsFiles = cells.some((cell) => cell.parquet)
  return profiles.filter(
    (profile) =>
      (!needsFiles || profile.maxFileMiB > 0) && cells.every((cell) => !missingKernel(cell, profile)),
  )
}

// Le choix d’un profil dépend des cellules vraiment demandées, pas du reste du carnet.
export class ProfileRequired extends Error {
  constructor(
    readonly ids: readonly string[],
    missing: KernelLanguage,
  ) {
    super('Choisissez un environnement Podman avec ' + labels[missing] + '.')
  }
}

export function checkProfile(plan: Cell[], profile?: RunnerProfile) {
  for (const cell of plan) {
    if (profile && cell.bindings?.length)
      throw new Error(
        'Les appels de fonctions entre langages nécessitent le navigateur. Vérifiez « ' +
          cell.name +
          ' ».',
      )
    const missing = missingKernel(cell, profile)
    if (!missing) continue
    if (!profile)
      throw new ProfileRequired(
        plan.map((item) => item.id),
        missing,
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
}
