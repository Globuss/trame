import {
  anomaliesSql,
  isQualitySource,
  parseQuality,
  qualitySql,
  type Cell,
  type QualityRule,
} from '@trame/domain'
import { planTableRead, type TableRead, type tableResult } from '@/lake/queries'
import type { Output } from './session'

export type QualityVerdict = {
  status: 'ok' | 'warning' | 'error'
  total: number
  anomalies: number
  measure: number | null
  previousVersion?: number
  version?: number
  previous?: number
  current?: number
}

function singleRow(value: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(value) || value.length !== 1) return
  const [row] = value
  if (row && typeof row === 'object' && !Array.isArray(row)) return row
}

function count(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
}

export function qualityVerdict(value: unknown): QualityVerdict | undefined {
  const row = singleRow(value)
  if (!row) return
  const { status, total, anomalies, measure, previous, current, previousVersion, version } = row
  if (
    !count(total) ||
    !count(anomalies) ||
    anomalies > total ||
    (measure !== null && !Number.isFinite(measure)) ||
    (anomalies === 0 ? status !== 'ok' : status !== 'warning' && status !== 'error')
  )
    return
  if ('previous' in row || 'current' in row || 'previousVersion' in row || 'version' in row) {
    if (
      total !== 1 ||
      !Number.isFinite(previous) ||
      !Number.isFinite(current) ||
      !count(previousVersion) ||
      !count(version) ||
      previousVersion < 1 ||
      version <= previousVersion
    )
      return
  }
  return row as QualityVerdict
}

// Le carnet et le registre conservent la règle. Seul le moteur voit le SELECT.
export function planQuality(cell: Cell, cells: ReadonlyMap<string, Cell>, compile = qualitySql) {
  const input = cells.get(cell.dependsOn[0])
  if (!input || !isQualitySource(input) || cell.dependsOn.length !== 1)
    throw new Error('Choisissez un tableau ou une vue à contrôler.')
  const rule = parseQuality(cell.source)
  if (rule.kind === 'variation' && !input.lakeId)
    throw new Error('Pour comparer les totaux, choisissez directement une table versionnée.')
  const query: Cell = { ...cell, type: 'sql', engine: 'duckdb', source: compile(rule, input.name) }
  return { query, rule }
}

// Le détail est une lecture du contrôle courant et de la même version de sa source.
// Une règle de variation compare des totaux et n'a pas de lignes individuelles.
export function planAnomalies(
  cell: Cell | undefined,
  expected: Output,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
) {
  const input = cell && results[cell.dependsOn[0]]
  if (
    cell?.type !== 'quality' ||
    cell.disabled ||
    expected !== results[cell.id] ||
    !expected.revision ||
    expected.stale ||
    expected.error ||
    !qualityVerdict(expected.value)?.anomalies ||
    !input?.revision ||
    input.stale ||
    input.error
  )
    throw new Error('Actualisez le contrôle avant de consulter les anomalies.')
  const { query } = planQuality(cell, cells, anomaliesSql)
  const table = planTableRead(query, cells, results)
  if (table?.source.lakeId !== expected.lake?.tableId || table?.version !== expected.lake?.version)
    throw new Error('La version contrôlée a changé.')
  return { query, table }
}

type Aggregate = ReturnType<typeof tableResult>

function amount(result: Aggregate, version: number) {
  const row = singleRow(result.value)
  if (result.truncated || result.lake.version !== version || !row)
    throw new Error('Impossible de vérifier le total de la version demandée.')
  if (row.invalid !== 0 || typeof row.amount !== 'number' || !Number.isFinite(row.amount))
    throw new Error(
      'La colonne doit contenir au moins un nombre et aucune valeur non numérique en v' + version + '.',
    )
  return row.amount
}

// Deux requêtes séquentielles, chacune sur un instantané fixé explicitement.
// Les identifiants d'instantanés ne sont pas forcément consécutifs.
export async function readVariation(
  plan: TableRead,
  rule: QualityRule,
  read: (plan: TableRead) => Promise<Aggregate>,
) {
  const { version } = plan
  if (!version || rule.threshold === undefined)
    throw new Error('Vérifiez la version et le seuil du contrôle.')
  const result = await read(plan)
  const current = amount(result, version)
  const index = result.lake.versions.indexOf(version)
  const previousVersion = result.lake.versions[index + 1]
  if (index < 0 || !previousVersion || previousVersion >= version)
    throw new Error('La variation nécessite une version précédente de cette table.')
  const previous = amount(await read({ ...plan, version: previousVersion }), previousVersion)
  const measure =
    previous === 0 ? (current === 0 ? 0 : null) : ((current - previous) / Math.abs(previous)) * 100
  if (measure !== null && !Number.isFinite(measure)) throw new Error('Variation hors plage numérique.')
  // Éviter qu’un arrondi flottant à la frontière déclenche une alerte.
  const tolerance = 8 * Number.EPSILON * Math.max(100, rule.threshold)
  const exceeded = measure === null || Math.abs(measure) > rule.threshold + tolerance
  const verdict: QualityVerdict = {
    total: 1,
    anomalies: exceeded ? 1 : 0,
    measure,
    status: exceeded ? rule.severity : 'ok',
    previousVersion,
    version,
    previous,
    current,
  }
  // Le verdict remplace l'agrégat SQL et possède ses propres colonnes.
  return {
    stdout: result.stdout,
    truncated: result.truncated,
    lake: { ...result.lake, previousVersion },
    value: [verdict],
  }
}
