import * as ui from '@/components/ui/notebook'
import { useEffect, useRef, useState, useId } from 'react'
import type { chartConfig } from '@/lib/session'
const number = (n: number, compact = false) =>
  new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: compact ? 1 : 2,
    notation: compact ? 'compact' : 'standard',
  }).format(n)
const human = (s: string) => s.replace(/^ca_(\d{4})$/, '$1').replaceAll('_', ' ')
const step = (max: number) => {
  const raw = (max || 1) / 4
  const p = 10 ** Math.floor(Math.log10(raw))
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((i) => i * p >= raw) ?? 10) * p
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

type Props = { config: ReturnType<typeof chartConfig>; rows: Record<string, unknown>[] }

const indicatorLabels = { sum: 'Somme', average: 'Moyenne', last: 'Dernière valeur', none: '' }

function summarize(values: number[], indicator: keyof typeof indicatorLabels) {
  if (!values.length || indicator === 'none') return null
  if (indicator === 'last') return values[values.length - 1]
  const total = values.reduce((sum, value) => sum + value, 0)
  return indicator === 'average' ? total / values.length : total
}

export function Plot({ config, rows }: Props) {
  const { title, x, y, compare, unit, kind, indicator = 'sum' } = config
  const id = useId().replaceAll(':', '')
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [hover, setHover] = useState<number>()
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(Math.max(185, e.contentRect.width)))
    if (box.current) observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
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
  const stride = step(max - min)
  const low = Math.floor(min / stride) * stride,
    high = Math.ceil((max || (!min ? 1 : 0)) / stride) * stride
  const h = width > 540 ? 207 : 186
  const right = width - 23,
    bottom = h - 29,
    top = 10,
    left = width < 420 ? 45 : 59
  const bar = kind === 'bar',
    n = rows.length
  const span = (right - left) / Math.max(1, bar ? n : n - 1)
  const X = (i: number) => (n === 1 ? (left + right) / 2 : left + span * (i + (bar ? 0.5 : 0)))
  const Y = (v: number) => top + ((high - v) * (bottom - top)) / (high - low)
  const ticks = Array.from(
    { length: Math.min(12, 1 + Math.round((high - low) / stride)) },
    (_, i) => low + i * stride,
  )
  const every = Math.max(1, Math.ceil(49 / span))
  const primary = 'var(--color-chart)',
    secondary = 'var(--color-comparison)'
  const value = (n: number) => number(n) + (unit ? ' ' + unit : '')
  const active = hover !== undefined && hover < n ? hover : undefined
  return (
    <div className="px-6 pt-4.5 pb-4 tabular-nums @max-[720px]:p-4">
      <div className="flex items-end justify-between flex-wrap gap-2">
        <div>
          <p className="text-ui font-medium tracking-tight wrap-anywhere text-subtle">
            {heading}
            {main !== null && (
              <span className="text-xs font-normal text-muted-foreground"> · {label}</span>
            )}
          </p>
          {main !== null && (
            <div className="flex gap-3 items-center flex-wrap">
              <strong className={ui.plotTotal} title={label + ' de la série principale'}>
                {value(main)}
              </strong>
              {baseline !== null &&
                (diff === null ? (
                  <span className="text-xs text-muted-foreground">
                    {human(compare)} · {value(baseline)}
                  </span>
                ) : (
                  <span
                    className={
                      'text-ui font-semibold wrap-anywhere [&_span]:text-xs [&_span]:font-normal [&_span]:text-muted-foreground ' +
                      (diff < 0 ? 'text-destructive' : 'text-primary')
                    }
                    title={label + ' de ' + human(compare) + ' · ' + value(baseline)}
                  >
                    {diff >= 0 ? '+' : ''}
                    {number(diff)} % <span>par rapport à {human(compare)}</span>
                  </span>
                ))}
            </div>
          )}
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-4 px-1 pb-2 text-xs wrap-anywhere text-subtle [&_span]:flex [&_span]:items-center [&_span]:gap-2 @max-[545px]:text-caption">
          {[y, compare].filter(Boolean).map((name, i) => (
            <span key={i}>
              <i
                className={
                  'block w-4 shrink-0 border-t-2 ' +
                  (i ? 'border-dashed border-comparison' : 'border-chart')
                }
              />
              {human(name)}
            </span>
          ))}
        </div>
      </div>
      <div
        className="relative mt-3 -ml-2 [&_svg]:block [&_text]:fill-muted-foreground [&_text]:text-caption @max-[545px]:mt-1 @max-[545px]:[&_text]:text-[0.625rem]"
        ref={box}
        onPointerLeave={() => setHover(undefined)}
      >
        <svg
          width="100%"
          height={h}
          role="img"
          aria-label={main === null ? heading : heading + ' · ' + label + ' ' + value(main)}
          onPointerMove={(e) => {
            const offset = e.clientX - e.currentTarget.getBoundingClientRect().left
            setHover(
              offset < left - 6 || offset > right + 6
                ? undefined
                : Math.max(0, Math.min(n - 1, Math.round((offset - X(0)) / span))),
            )
          }}
        >
          <defs>
            <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={primary} stopOpacity=".14" />
              <stop offset="100%" stopColor={primary} stopOpacity=".015" />
            </linearGradient>
          </defs>
          {ticks.map((v, i) => (
            <g key={i}>
              <line
                x1={left}
                x2={right}
                y1={Y(v)}
                y2={Y(v)}
                stroke="var(--color-border)"
                strokeDasharray={v === 0 ? '0' : '3 4'}
              />
              <text x={left - 11} y={Y(v) + 4} textAnchor="end">
                {number(v, true)}
              </text>
            </g>
          ))}
          {rows.map(
            (r, i) =>
              i % every === 0 && (
                <text key={i} x={X(i)} y={h - 6} textAnchor="middle">
                  {String(r[x]).slice(0, 7)}
                </text>
              ),
          )}
          {series.map((arr, k) => {
            const color = k === 0 ? primary : secondary
            const points = arr.map((v, i) => [X(i), Y(v)])
            if (bar)
              return (
                <g key={k}>
                  {arr.map((v, i) => (
                    <rect
                      key={i}
                      fill={color}
                      x={X(i) + span * (k / series.length - 0.5) * 0.72}
                      y={Math.min(Y(v), Y(0))}
                      width={(span * 0.69) / series.length}
                      height={Math.abs(Y(v) - Y(0))}
                      rx="2"
                    />
                  ))}
                </g>
              )
            const path = linePath(points)
            return (
              <g key={k}>
                {k === 0 && (
                  <path
                    d={path + 'L' + X(n - 1) + ' ' + bottom + 'L' + X(0) + ' ' + bottom + 'Z'}
                    fill={'url(#' + id + ')'}
                  />
                )}
                <path
                  d={path}
                  stroke={color}
                  strokeLinecap="round"
                  fill="none"
                  strokeWidth={k ? 2 : 2.6}
                  strokeDasharray={k ? '5 5' : 'none'}
                />
                {points.map(
                  ([cx, cy], i) =>
                    (i === n - 1 || i === active) && (
                      <circle
                        key={i}
                        cx={cx}
                        cy={cy}
                        fill={color}
                        r={i === active ? 5 : 4}
                        stroke="white"
                        strokeWidth="1.5"
                      />
                    ),
                )}
              </g>
            )
          })}
          {active !== undefined && (
            <line
              x1={X(active)}
              x2={X(active)}
              y1={top}
              y2={bottom}
              stroke="var(--color-muted-foreground)"
              strokeDasharray="2 4"
            />
          )}
        </svg>
        {active !== undefined && (
          <div
            className="pointer-events-none absolute top-2.5 w-[min(10rem,100%)] rounded-lg border bg-background/95 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-subtle shadow-sm [&>div]:flex [&>div]:items-center [&>div]:gap-1.5 [&_strong]:ml-auto [&_strong]:text-foreground print:hidden"
            style={{
              left: Math.max(
                0,
                Math.min(width - 158, X(active) + 172 > width ? X(active) - 172 : X(active) + 14),
              ),
            }}
          >
            <b>{String(rows[active][x])}</b>
            {[y, compare].filter(Boolean).map((key, i) => (
              <div key={i}>
                <i
                  className={
                    'block w-4 shrink-0 border-t-2 ' +
                    (i ? 'border-dashed border-comparison' : 'border-chart')
                  }
                />
                <span>{human(key)}</span>
                <strong>{value(Number(rows[active][key]))}</strong>
              </div>
            ))}
          </div>
        )}
        <table className="sr-only">
          <caption>{title}</caption>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {[x, y, compare].filter(Boolean).map((k) => (
                  <td key={k}>{String(r[k])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
