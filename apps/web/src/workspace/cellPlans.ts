import {
  affectedCells,
  defaultParameter,
  defaultQuality,
  isQualitySource,
  sqlMutationTarget,
  type Cell,
  type CellType,
  type Command,
  type Notebook,
} from '@trame/domain'
import { asTable } from '@/lib/tabular'
import { isSqlPreview } from '@/lib/sql-query'
import type { Output } from '@/lib/session'
import { freshName, makeCell, suggestChart } from '@/lib/templates'

type Context = { doc: Notebook; results: Record<string, Output> }

// Une insertion de code ne doit jamais parcourir les données de tous les résultats précédents.
function precedingTable(
  { doc, results }: Context,
  type: CellType,
  index: number,
  excluded?: Set<string>,
) {
  if (type !== 'chart' && type !== 'sql' && type !== 'quality') return
  for (let i = index - 1; i >= 0; i--) {
    const cell = doc.cells[i]
    if (
      cell.disabled ||
      excluded?.has(cell.id) ||
      (type === 'quality' && !isQualitySource(cell)) ||
      (type === 'chart' && isSqlPreview(cell, results[cell.id]))
    )
      continue
    if (
      cell.type === 'data' ||
      cell.view ||
      (type === 'quality' && cell.type === 'sql') ||
      asTable(results[cell.id]?.value)
    )
      return cell
  }
}

export function isJsonTable(text: string) {
  try {
    return !!asTable(JSON.parse(text))
  } catch {
    return false
  }
}
const outputName = (type: CellType) =>
  (
    ({
      markdown: 'note',
      data: 'donnees',
      parameter: 'parametre',
      chart: 'graphique',
      quality: 'controle',
      sql: 'requete',
    }) as Partial<Record<CellType, string>>
  )[type] ?? type
export const isNewNote = (c: Cell) => c.type === 'markdown' && /^note(?:_\d+)?$/.test(c.name)
export function emptyNote(doc: Notebook) {
  const first = doc.cells[0]
  return doc.cells.length === 1 && isNewNote(first) && !first.disabled && !first.source
    ? first
    : undefined
}

export function planInsertion(state: Context, type: CellType, index: number, from?: Cell) {
  const { doc } = state
  const sourceDoc =
    type === 'chart' && from && isSqlPreview(from, state.results[from.id])
      ? undefined
      : (from ?? precedingTable(state, type, index))
  const key = sourceDoc?.name
  const output = sourceDoc && state.results[sourceDoc.id]
  const duckdb =
    type === 'sql' &&
    (isSqlPreview(sourceDoc, output) || sourceDoc?.engine === 'duckdb' || !!output?.emptySchema)
  const rows = type === 'chart' && output && !output.stale ? asTable(output.value) : null
  const graph = suggestChart(rows && rows.length <= 1000 ? rows : null)
  const sources = {
    markdown: '',
    parameter: JSON.stringify(defaultParameter()),
    quality: JSON.stringify(defaultQuality),
    data: JSON.stringify(
      [
        { produit: 'A', ventes: 10 },
        { produit: 'B', ventes: 15 },
      ],
      null,
      2,
    ),
    sql: key ? 'SELECT * FROM "' + key + '"' + (duckdb ? ';' : ' LIMIT 10;') : 'SELECT 1 AS resultat;',
    python: 'sum([1, 2, 3])',
    r: 'valeurs <- c(1, 2, 3)\nmean(valeurs)',
    javascript: '[1, 2, 3].map(n => n * 2)',
    typescript: 'const total: number = 1 + 2 + 3\ntotal',
    rust: 'let total: u64 = (1..=1_000).sum();\njson!({ "total": total })',
    chart: JSON.stringify(graph),
  }
  const name = freshName(doc, outputName(type))
  const cell = makeCell(
    type,
    name,
    sources[type],
    sourceDoc && ['chart', 'sql', 'quality'].includes(type) ? [sourceDoc.id] : [],
  )
  if (duckdb) cell.engine = 'duckdb'
  return { cell, preview: type === 'chart' && !!graph.x && !!graph.y }
}

export function requiresConfirmation(cell: Cell, to: CellType, text: string) {
  return (
    !!cell.source.trim() &&
    !!text.trim() &&
    (to === 'chart' || to === 'quality' || to === 'parameter' || (to === 'data' && !isJsonTable(text)))
  )
}

export function planConversion(
  current: Context,
  cell: Cell,
  to: CellType,
  text: string,
  focus?: string,
) {
  const { id } = cell
  const previous = () =>
    precedingTable(
      current,
      to,
      current.doc.cells.findIndex((c) => c.id === id),
      new Set(affectedCells(current.doc, id)),
    )
  let dependsOn = cell.dependsOn.filter(
    (dep) =>
      to === 'sql' ||
      to === 'quality' ||
      !isSqlPreview(
        current.doc.cells.find((c) => c.id === dep),
        current.results[dep],
      ),
  )
  let source = text
  let preview = false
  if (to === 'quality') {
    const candidate =
      current.doc.cells.find((c) => dependsOn.includes(c.id) && isQualitySource(c)) ?? previous()
    dependsOn = candidate ? [candidate.id] : []
    source = JSON.stringify(defaultQuality)
  } else if (to === 'chart') {
    const candidate = dependsOn.find((dep) => asTable(current.results[dep]?.value)) ?? previous()?.id
    dependsOn = candidate ? [candidate] : []
    const output = candidate ? current.results[candidate] : undefined
    const rows = output && !output.stale ? asTable(output.value) : null
    const config = suggestChart(rows && rows.length <= 1000 ? rows : null)
    preview = !!config.x && !!config.y
    source = JSON.stringify(config)
  } else if (to === 'data' || to === 'parameter' || to === 'markdown') {
    dependsOn = []
    if (to === 'parameter') source = JSON.stringify(defaultParameter())
    if (to === 'data' && !isJsonTable(text)) source = ''
  } else if (to === 'sql' && !text.trim() && !dependsOn.length) {
    const table = previous()
    if (table) dependsOn = [table.id]
  }
  const name = isNewNote(cell) && focus === id ? freshName(current.doc, outputName(to)) : undefined
  const engine =
    to === 'sql' &&
    (sqlMutationTarget(text) ||
      current.doc.cells.some(
        (c) =>
          dependsOn.includes(c.id) &&
          (isSqlPreview(c, current.results[c.id]) ||
            c.engine === 'duckdb' ||
            current.results[c.id]?.emptySchema),
      ))
      ? 'duckdb'
      : undefined
  const command: Extract<Command, { type: 'convert' }> = {
    type: 'convert',
    id,
    to,
    source,
    dependsOn,
    name,
    engine,
  }
  return { command, preview }
}
