import { linkedFormat } from '@trame/domain'
import type { Cell } from '@trame/domain'
import {
  isKernelLanguage,
  supportsBrowser,
  MAX_RUST_MODULES,
  type KernelLanguage,
} from '@trame/execution-contract'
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
  if (cell.lakeId) return
  if (cell.type === 'quality' || linkedFormat(cell) || cell.engine === 'duckdb') return 'duckdb'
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

function pythonReads(cells: Cell[], accepts: (source: Cell) => boolean) {
  const files = new Set(cells.filter(accepts).map((c) => c.id))
  return (
    files.size > 0 && cells.some((c) => c.type === 'python' && c.dependsOn.some((id) => files.has(id)))
  )
}
const file = (cell: Cell) => !cell.lakeId && !!linkedFormat(cell)
const view = (cell: Cell) => !!cell.view
export function needsPythonView(cells: Cell[]) {
  return pythonReads(cells, view)
}

export function browserCompatible(cells: Cell[]) {
  return !cells.some((cell) => missingKernel(cell)) && !pythonReads(cells, (c) => file(c) || view(c))
}

export function isRustBinding(binding: { alias: string }) {
  return binding.alias.includes('.')
}

export function callsRust(cell: Cell) {
  return cell.bindings?.some(isRustBinding)
}

export function callsPython(cell: Cell) {
  return cell.bindings?.some((binding) => !isRustBinding(binding))
}

export function compatibleProfiles(cells: Cell[], profiles: RunnerProfile[]) {
  const needsPythonFunctions = cells.some(callsPython)
  const needsRustFunctions = cells.some(callsRust)
  const needsFiles = cells.some((cell) => !cell.lakeId && linkedFormat(cell))
  const needsCsv = cells.some((cell) => !cell.lakeId && cell.delimited)
  const needsPythonFiles = needsFiles && pythonReads(cells, file)
  const needsRelation = needsPythonView(cells)
  return profiles.filter(
    (profile) =>
      (!needsPythonFunctions || profile.pythonFunctions) &&
      (!needsRustFunctions || profile.rustFunctions) &&
      (!needsFiles || profile.maxFileMiB > 0) &&
      (!needsCsv || profile.csvFiles) &&
      (!needsPythonFiles || profile.capabilities?.python?.parquet) &&
      (!needsRelation || profile.materializeViews) &&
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
  // Le moteur Rust seul suffit pour calculer une valeur. Une fonction liée
  // exige aussi le pont du profil, qui a pu changer depuis l’ouverture du carnet.
  const needsRustFunctions = plan.some(callsRust)
  if (needsRustFunctions) {
    for (const cell of plan) {
      const rust = cell.bindings?.filter(isRustBinding)
      if (rust?.length && new Set(rust.map((b) => b.cellId)).size > MAX_RUST_MODULES)
        throw new Error(
          'Dans « ' + cell.name + ' », limitez les appels aux fonctions de quatre cellules Rust.',
        )
    }
    if (!profile?.rustFunctions)
      throw new ProfileRequired(
        plan.map((cell) => cell.id),
        'rust',
      )
  }
  if (needsPythonView(plan)) {
    if (!profile?.materializeViews)
      throw new ProfileRequired(
        plan.map((cell) => cell.id),
        'python',
      )
    if (interactive)
      throw new Error('Choisissez le mode reproductible pour lire une vue DuckDB dans Python.')
  }
  if (pythonReads(plan, file)) {
    if (!profile)
      throw new ProfileRequired(
        plan.map((cell) => cell.id),
        'python',
      )
    if (!profile.capabilities?.python?.parquet || interactive)
      throw new Error(
        'Pour lire un fichier Parquet, CSV ou TSV en Python, choisissez un profil Analyse ou Jupyter à jour en mode reproductible. En mode interactif, liez le résultat réduit d’une requête DuckDB.',
      )
  }
  for (const cell of plan) {
    if (!cell.lakeId && cell.delimited && profile && !profile.csvFiles)
      throw new Error(
        'Ce profil ne lit pas les CSV et TSV liés. Utilisez le navigateur ou un profil Podman à jour.',
      )
    if (profile && !profile.pythonFunctions && callsPython(cell)) {
      const remedy = browserCompatible(plan)
        ? 'Choisissez le navigateur ou reconstruisez les images Podman puis redémarrez Trame.'
        : 'Reconstruisez les images Podman puis redémarrez Trame.'
      throw new Error(
        `Le profil « ${profile.label} » ne permet pas les appels Python de « ${cell.name} ». ${remedy}`,
      )
    }
    const missing = missingKernel(cell, profile)
    if (!missing) continue
    if (!profile || needsRustFunctions)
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
