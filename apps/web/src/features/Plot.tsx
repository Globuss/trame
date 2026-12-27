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
export function Plot({ config, rows }: Props) {
  const { title, x, y, compare, unit, kind } = config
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
  const sum = (arr: number[]) => arr.reduce((s, n) => s + n, 0)
  const a = sum(first),
    b = sum(second)
  const diff = b ? ((a - b) * 100) / Math.abs(b) : null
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
  const primary = '#137861',
    secondary = '#ce8250'
  const value = (n: number) => number(n) + (unit ? ' ' + unit : '')
  const active = hover !== undefined && hover < n ? hover : undefined
  return (
    <div className="plot">
      <div className="flex items-end justify-between flex-wrap gap-2">
        <div>
          <p className="chart-caption">{title || human(y)}</p>
          <div className="flex gap-3 items-center flex-wrap">
            <strong className="plot-total" title="Somme de la série principale">
              {value(a)}
            </strong>
            {diff !== null && (
              <span
                className={'gain ' + (diff < 0 ? 'negative' : '')}
                title="Écart entre les deux totaux"
              >
                {diff >= 0 ? '+' : ''}
                {number(diff)} % <span>par rapport à {human(compare)}</span>
              </span>
            )}
          </div>
        </div>
        <div className="legend">
          {[y, compare].filter(Boolean).map((name, i) => (
            <span key={i}>
              <i className={i ? 'comp' : ''} />
              {human(name)}
            </span>
          ))}
        </div>
      </div>
      <div className="plot-body" ref={box} onPointerLeave={() => setHover(undefined)}>
        <svg
          width="100%"
          height={h}
          role="img"
          aria-label={title + ' · total ' + value(a)}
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
                stroke="#e4e9e6"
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
              stroke="#758980"
              strokeDasharray="2 4"
            />
          )}
        </svg>
        {active !== undefined && (
          <div
            className="plot-tip"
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
                <i className={i ? 'comp' : ''} />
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
