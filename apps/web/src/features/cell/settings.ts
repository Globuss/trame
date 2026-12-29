import { linkedFormat, affectedCells, type Cell, type Notebook } from '@trame/domain'
import { chartConfig } from '@/lib/session'
import { asTable } from '@/lib/tabular'

export type ChartConfig = ReturnType<typeof chartConfig>

const fallbackConfig = {
  title: 'Mon graphique',
  x: '',
  y: '',
  compare: '',
  kind: 'line' as const,
  unit: '',
}
export function readConfig(c: Cell): ChartConfig {
  try {
    return chartConfig(c)
  } catch {
    return fallbackConfig
  }
}

export function eligibleSources(doc: Notebook, cell: Cell) {
  const desc = new Set(affectedCells(doc, cell.id))
  return doc.cells.filter(
    (c) =>
      c.type !== 'markdown' &&
      !desc.has(c.id) &&
      (!c.view || cell.type === 'sql' || (cell.type !== 'chart' && cell.dependsOn.includes(c.id))) &&
      (!linkedFormat(c) || cell.type === 'sql' || cell.type === 'python'),
  )
}

export function chartRows(source: Cell | undefined, result: unknown) {
  if (source?.view) return null
  if (source?.type !== 'data') return asTable(result)
  try {
    return asTable(JSON.parse(source.source))
  } catch {
    return null
  }
}
