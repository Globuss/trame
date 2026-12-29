import type { chartConfig } from '@/lib/session'
export type PlotProps = {
  config: ReturnType<typeof chartConfig>
  rows: Record<string, unknown>[]
  externalTitle?: boolean
}

const format = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 })
const small = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 3 })
const short = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 3, notation: 'compact' })
const scientific = new Intl.NumberFormat('fr-FR', {
  maximumSignificantDigits: 3,
  notation: 'scientific',
})
export function number(n: number, compact = false) {
  const magnitude = Math.abs(n)
  const formatter =
    (n !== 0 && magnitude < 0.0001) || (compact && magnitude >= 1e15)
      ? scientific
      : compact
        ? short
        : n !== 0 && magnitude < 0.01
          ? small
          : format
  return formatter.format(n)
}
export const human = (s: string) => s.replace(/^ca_(\d{4})$/, '$1').replaceAll('_', ' ')
const step = (max: number) => {
  const raw = (max || 1) / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((i) => i * p >= raw) ?? 10) * p
}
function verticalAxis(min: number, max: number, top: number, bottom: number) {
  // Les deux bornes sont finies, mais leur différence peut déborder. Ramener
  // les amplitudes extrêmes près de 1 avant de calculer le pas et les pixels.
  const magnitude = Math.max(-min, max)
  const scale = magnitude > 1e300 || (magnitude > 0 && magnitude < 1e-300) ? magnitude : 1
  const stride = step(max / scale - min / scale)
  const low = Math.floor(min / scale / stride) * stride
  const high = Math.ceil((max / scale || (!min ? 1 : 0)) / stride) * stride
  const ticks: number[] = []
  const count = Math.min(12, 1 + Math.round((high - low) / stride))
  for (let i = 0; i < count; i++) {
    const value = low + i * stride
    const tick = Math.abs(value) < stride * 1e-8 ? 0 : value * scale
    if (Number.isFinite(tick) && tick !== ticks.at(-1)) ticks.push(tick)
  }
  const Y = (v: number) => top + ((high - v / scale) / (high - low)) * (bottom - top)
  return { ticks, Y }
}
function linePath(points: number[][]) {
  return points
    .map(([x, y], i) => {
      if (!i) return 'M' + x + ' ' + y
      const [px, py] = points[i - 1]
      const dx = (x - px) / 3
      // Limit tangents at extrema so the line never overshoots either observation.
      const slope = (j: number) => {
        const prev = points[j - 1],
          next = points[j + 1]
        if (!prev || !next) return 0
        if ((prev[1] - points[j][1]) * (next[1] - points[j][1]) >= 0) return 0
        return (
          Math.sign(next[1] - prev[1]) *
          Math.min(
            Math.abs(next[1] - prev[1]) / 6,
            Math.abs(points[j][1] - prev[1]) * 0.6,
            Math.abs(next[1] - points[j][1]) * 0.6,
          )
        )
      }
      return (
        'C' +
        (px + dx) +
        ' ' +
        (py + slope(i - 1)) +
        ' ' +
        (x - dx) +
        ' ' +
        (y - slope(i)) +
        ' ' +
        x +
        ' ' +
        y
      )
    })
    .join(' ')
}

export const indicatorLabels = { sum: 'Somme', average: 'Moyenne', last: 'Dernière valeur', none: '' }

function summarize(values: number[], indicator: keyof typeof indicatorLabels) {
  if (!values.length || indicator === 'none') return null
  if (indicator === 'last') return values[values.length - 1]
  const total = values.reduce((sum, value) => sum + value, 0)
  return indicator === 'average' ? total / values.length : total
}

export const formatValue = (n: number, unit: string) => number(n) + (unit ? ' ' + unit : '')
export function buildPlot({ rows, config }: PlotProps, width: number) {
  const { title, x, y, compare, unit, kind, indicator = 'sum' } = config
  const first = rows.map((r) => Number(r[y]))
  const second = compare ? rows.map((r) => Number(r[compare])) : []
  const heading = title || human(y)
  const label = indicatorLabels[indicator]
  const main = summarize(first, indicator)
  const baseline = summarize(second, indicator)
  const diff =
    main !== null && baseline !== null && baseline !== 0
      ? ((main - baseline) / Math.abs(baseline)) * 100
      : null
  const series = [first, ...(compare ? [second] : [])]
  const max = Math.max(...first, ...second, 0),
    min = Math.min(...first, ...second, 0)
  const h = width > 540 ? 234 : 188
  const bottom = h - 30,
    top = 12
  const { ticks, Y } = verticalAxis(min, max, top, bottom)
  const labels = rows.map((row) => {
    const text = String(row[x])
    const iso = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(text)
    if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1]
    return text.length > 9 ? text.slice(0, 8) + '…' : text
  })
  const gap = Math.max(43, Math.max(...labels.map((text) => text.length)) * 7 + 11)
  const lastLabels = series.map((values) => formatValue(values[rows.length - 1], unit))
  const endWidth = Math.max(...lastLabels.map((label) => label.length)) * 8 + 20
  const labelEnds = kind === 'line' && width >= 610 && rows.length > 1 && endWidth <= 124
  const ends = series.map((values) => Y(values[rows.length - 1]))
  const showEnds = labelEnds && (ends.length === 1 || Math.abs(ends[1] - ends[0]) >= 20)
  const right = width - (showEnds ? Math.max(endWidth, gap / 2) : gap / 2)
  const left = Math.max(gap / 2, Math.max(...ticks.map((v) => number(v, true).length)) * 7 + 13)
  const bar = kind === 'bar',
    n = rows.length
  const span = (right - left) / Math.max(1, bar ? n : n - 1)
  const X = (i: number) => (n === 1 ? (left + right) / 2 : left + span * (i + (bar ? 0.5 : 0)))
  const every = Math.max(1, Math.ceil(gap / span))
  const labelIndices = labels
    .map((_, i) => i)
    .filter((i) => i === n - 1 || (i % every === 0 && n - 1 - i >= every))
  const paths = bar ? [] : series.map((arr) => linePath(arr.map((v, i) => [X(i), Y(v)])))

  return {
    heading,
    label,
    main,
    baseline,
    diff,
    series,
    paths,
    span,
    left,
    right,
    top,
    bottom,
    h,
    ticks,
    labels,
    labelIndices,
    bar,
    n,
    X,
    Y,
    showEnds,
    lastLabels,
  }
}
export type PlotModel = ReturnType<typeof buildPlot>
