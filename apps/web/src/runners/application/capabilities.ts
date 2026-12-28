import type { Cell } from '@trame/domain'
import { isKernelLanguage, supportsBrowser, type KernelLanguage } from '@trame/execution-contract'
import type { RunnerProfile } from './execution'

export const labels: Record<KernelLanguage, string> = {
  python: 'Python',
  rust: 'Rust',
  r: 'R',
  sql: 'SQLite',
  duckdb: 'DuckDB',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
}

function engine(cell: Cell) {
  if (cell.parquet || cell.engine === 'duckdb') return 'duckdb'
  return isKernelLanguage(cell.type) ? cell.type : undefined
}

export function interactiveLanguages(profile: RunnerProfile) {
  return profile.languages.filter((language) => profile.capabilities?.[language]?.interactive)
}

export function interactiveLabels(profile: RunnerProfile) {
  return interactiveLanguages(profile)
    .map((language) => labels[language])
    .join(', ')
}

export function usesSession(cell: Cell, profile?: RunnerProfile) {
  const language = engine(cell)
  if (!language) return false
  return profile
    ? !!profile.capabilities?.[language]?.interactive
    : supportsBrowser(language) && language !== 'duckdb'
}

export function missingKernel(cell: Cell, profile?: RunnerProfile) {
  const language = engine(cell)
  if (!language) return
  const supported = profile ? profile.languages.includes(language) : supportsBrowser(language)
  return supported ? undefined : language
}

function pythonParquet(cells: Cell[]) {
  const files = new Set(cells.filter((c) => c.parquet).map((c) => c.id))
  return (
    files.size > 0 && cells.some((c) => c.type === 'python' && c.dependsOn.some((id) => files.has(id)))
  )
}

export function compatibleProfiles(cells: Cell[], profiles: RunnerProfile[]) {
  if (cells.some((cell) => cell.bindings?.length)) return []
  const needsFiles = cells.some((cell) => cell.parquet)
  const needsPythonFiles = needsFiles && pythonParquet(cells)
  return profiles.filter(
    (profile) =>
      (!needsFiles || profile.maxFileMiB > 0) &&
      (!needsPythonFiles || profile.capabilities?.python?.parquet) &&
      cells.every((cell) => !missingKernel(cell, profile)),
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

export function checkProfile(plan: Cell[], profile?: RunnerProfile, interactive = false) {
  if (pythonParquet(plan)) {
    if (!profile)
      throw new ProfileRequired(
        plan.map((cell) => cell.id),
        'python',
      )
    if (!profile.capabilities?.python?.parquet || interactive)
      throw new Error(
        'Pour lire un fichier Parquet en Python, choisissez le profil Jupyter en mode reproductible. En mode interactif, liez le résultat d’une requête DuckDB.',
      )
  }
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
