import { useEffect, useRef, useState, useId, type PointerEvent } from 'react'
import type { chartConfig } from '@/lib/session'
const number = (n: number, compact = false) =>
  new Intl.NumberFormat('fr-FR', {
    ...(compact || (n !== 0 && Math.abs(n) < 0.01)
      ? { maximumSignificantDigits: 3 }
      : { maximumFractionDigits: 2 }),
    notation: n !== 0 && Math.abs(n) < 0.0001 ? 'scientific' : compact ? 'compact' : 'standard',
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

function Sample({ bar, secondary }: { bar: boolean; secondary: boolean }) {
  const color = secondary ? 'text-comparison' : 'text-chart'
  if (bar)
    return (
      <svg aria-hidden="true" width="8" height="12" className={'shrink-0 ' + color}>
        <path d="M4 0V12" stroke="currentColor" strokeWidth="8" />
      </svg>
    )
  return (
    <svg aria-hidden="true" width="25" height="10" className={'shrink-0 ' + color}>
      <path
        d="M1 5H23"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray={secondary ? '4 3' : undefined}
      />
      <circle cx="22" cy="5" r="3" fill="currentColor" />
    </svg>
  )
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
  const h = width > 540 ? 208 : 191
  const ticks = Array.from({ length: Math.min(12, 1 + Math.round((high - low) / stride)) }, (_, i) => {
    const v = low + i * stride
    return Math.abs(v) < stride * 1e-8 ? 0 : v
  })
  const labels = rows.map((row) => {
    const text = String(row[x])
    const iso = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(text)
    if (iso) return iso[3] + '/' + iso[2] + '/' + iso[1]
    return text.length > 9 ? text.slice(0, 8) + '…' : text
  })
  const gap = Math.max(43, Math.max(...labels.map((text) => text.length)) * 7 + 11)
  const right = width - gap / 2,
    bottom = h - 30,
    top = 10,
    left = Math.max(gap / 2, Math.max(...ticks.map((v) => number(v, true).length)) * 7 + 13)
  const bar = kind === 'bar',
    n = rows.length
  const span = (right - left) / Math.max(1, bar ? n : n - 1)
  const X = (i: number) => (n === 1 ? (left + right) / 2 : left + span * (i + (bar ? 0.5 : 0)))
  const Y = (v: number) => top + ((high - v) * (bottom - top)) / (high - low)
  const every = Math.max(1, Math.ceil(gap / span))
  const labelIndices = labels
    .map((_, i) => i)
    .filter((i) => i === n - 1 || (i % every === 0 && n - 1 - i >= every))
  const primary = 'var(--color-chart)',
    secondary = 'var(--color-comparison)'
  const value = (n: number) => number(n) + (unit ? ' ' + unit : '')
  const active = hover !== undefined && hover >= 0 && hover < n ? hover : undefined
  const names = [y, compare].filter(Boolean)
  const paths = bar ? [] : series.map((arr) => linePath(arr.map((v, i) => [X(i), Y(v)])))
  const inspect = (event: PointerEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const offset = ((event.clientX - bounds.left) * width) / bounds.width
    setHover(
      offset < left - 6 || offset > right + 6
        ? undefined
        : Math.max(0, Math.min(n - 1, Math.round((offset - X(0)) / span))),
    )
  }
  return (
    <figure className="px-6 pt-4 pb-3 tabular-nums @max-[720px]:p-4 print:break-inside-avoid">
      <figcaption className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 wrap-anywhere">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium tracking-tight text-heading">
            {heading}
            {main !== null && (
              <span className="border-l pl-3 font-mono text-caption font-normal tracking-normal text-muted-foreground">
                {label}
              </span>
            )}
          </p>
          {main !== null && (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <strong
                className="font-serif text-[2.5rem] leading-tight font-semibold tracking-tight text-foreground @max-[545px]:text-[2rem]"
                title={label + ' de ' + human(y)}
              >
                {value(main)}
              </strong>
              {baseline !== null &&
                (diff === null ? (
                  <span className="font-mono text-xs text-comparison">
                    {human(compare)} ({value(baseline)})
                  </span>
                ) : (
                  <span
                    className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-subtle"
                    title={label + ' de ' + human(compare) + ' (' + value(baseline) + ')'}
                  >
                    <span className="font-mono text-sm font-semibold text-primary">
                      {diff >= 0 ? '+' : ''}
                      {number(diff)} %
                    </span>
                    <span>par rapport à {human(compare)}</span>
                  </span>
                ))}
            </div>
          )}
        </div>
        <div
          className="flex max-w-full flex-wrap items-center gap-x-5 gap-y-1.5 pb-1.5 font-mono text-xs text-subtle @max-[545px]:pb-0"
          role="group"
          aria-label="Légende"
        >
          {names.map((name, i) => (
            <span key={i} className="flex min-w-0 items-center gap-2">
              <Sample bar={bar} secondary={i > 0} />
              {human(name)}
            </span>
          ))}
        </div>
      </figcaption>
      <div ref={box} className="relative mt-3">
        <span className="sr-only" id={id + '-help'}>
          Utilisez les flèches gauche et droite pour lire les valeurs. Échap ferme l’infobulle.
        </span>
        <svg
          className="block h-auto w-full cursor-crosshair touch-pan-y rounded-sm font-mono text-caption [&_text]:fill-muted-foreground @max-[545px]:text-[0.65625rem]"
          viewBox={'0 0 ' + width + ' ' + h}
          role="img"
          aria-label={main === null ? heading : heading + ', ' + label + ' ' + value(main)}
          aria-describedby={id + '-help'}
          tabIndex={0}
          onPointerMove={inspect}
          onPointerDown={inspect}
          onPointerLeave={(event) => {
            if (event.pointerType !== 'touch') setHover(undefined)
          }}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) setHover(0)
          }}
          onBlur={() => setHover(undefined)}
          onKeyDown={(event) => {
            switch (event.key) {
              case 'Home':
                setHover(0)
                break
              case 'End':
                setHover(n - 1)
                break
              case 'ArrowLeft':
                setHover(Math.max(0, (active ?? n) - 1))
                break
              case 'ArrowRight':
                setHover(Math.min(n - 1, (active ?? -1) + 1))
                break
              case 'Escape':
                setHover(undefined)
                break
              default:
                return
            }
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          {!bar && n > 1 && (
            <defs>
              <pattern
                id={id}
                width="5"
                height="5"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(35)"
              >
                <path d="M2.5 0V5" stroke={primary} strokeOpacity=".22" strokeWidth="1" />
              </pattern>
            </defs>
          )}
          {ticks.map((v, i) => (
            <g key={i}>
              <line
                x1={left}
                x2={right}
                y1={Y(v)}
                y2={Y(v)}
                stroke={v === 0 ? 'var(--color-muted-foreground)' : 'var(--color-border)'}
                strokeOpacity={v === 0 ? '.6' : '1'}
                strokeDasharray={v === 0 ? undefined : '2 4'}
              />
              <text x={left - 11} y={Y(v) + 4} textAnchor="end">
                {number(v, true)}
              </text>
            </g>
          ))}
          {labelIndices.map((i) => (
            <g key={i}>
              <path d={'M' + X(i) + ' ' + bottom + 'v5'} stroke="var(--color-border)" />
              <text x={X(i)} y={h - 6} textAnchor="middle">
                {labels[i]}
              </text>
            </g>
          ))}
          <g
            key={kind}
            className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 print:animate-none"
          >
            {!bar && n > 1 && (
              <path
                d={paths[0] + 'L' + X(n - 1) + ' ' + Y(0) + 'L' + X(0) + ' ' + Y(0) + 'Z'}
                fill={'url(#' + id + ')'}
              />
            )}
            {active !== undefined && (
              <line
                className="motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 print:hidden"
                x1={X(active)}
                x2={X(active)}
                y1={top}
                y2={bottom}
                stroke="var(--color-muted-foreground)"
                strokeDasharray="2 3"
              />
            )}
            {series.map((arr, k) => {
              const color = k === 0 ? primary : secondary
              if (bar) {
                const groupWidth = Math.min(80, span * 0.72)
                const size = groupWidth / series.length
                const spacing = Math.min(3, size * 0.1)
                return (
                  <g key={k}>
                    {arr.map((v, i) => (
                      <rect
                        key={i}
                        className="motion-safe:transition-opacity motion-safe:duration-150 print:opacity-100"
                        opacity={active !== undefined && active !== i ? '.62' : '1'}
                        fill={color}
                        x={X(i) - groupWidth / 2 + size * k + spacing / 2}
                        y={Math.min(Y(v), Y(0))}
                        width={size - spacing}
                        height={Math.abs(Y(v) - Y(0))}
                        rx="1"
                      />
                    ))}
                  </g>
                )
              }
              return (
                <g key={k}>
                  <path
                    d={paths[k]}
                    stroke={color}
                    strokeLinecap="round"
                    fill="none"
                    strokeWidth={k ? 1.8 : 2.5}
                    strokeDasharray={k ? '5 5' : undefined}
                  />
                  {arr.map(
                    (v, i) =>
                      (i === n - 1 || i === active) && (
                        <circle
                          key={i}
                          className={
                            i === n - 1
                              ? undefined
                              : 'motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 print:hidden'
                          }
                          cx={X(i)}
                          cy={Y(v)}
                          fill={color}
                          r={i === active ? 5 : 4.5}
                          stroke="var(--color-background)"
                          strokeWidth="1.75"
                        />
                      ),
                  )}
                </g>
              )
            })}
          </g>
        </svg>
        <div aria-live="polite" aria-atomic="true" className="pointer-events-none print:hidden">
          {active !== undefined && (
            <div
              className={
                'absolute top-2.5 w-[min(11rem,100%)] rounded-md border bg-popover/95 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-popover-foreground shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 ' +
                (X(active) < width / 2 ? 'right-0' : 'left-0')
              }
            >
              <b className="font-medium">{String(rows[active][x])}</b>
              {names.map((key, i) => (
                <div key={i} className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-subtle">
                  <Sample bar={bar} secondary={i > 0} />
                  <span>{human(key)}</span>
                  <strong className="ml-auto font-mono font-medium text-foreground">
                    {value(series[i][active])}
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="sr-only">
          <table>
            <caption>
              {heading}
              {unit ? ' (' + unit + ')' : ''}
            </caption>
            <thead>
              <tr>
                {[x, ...names].map((k, i) => (
                  <th key={i} scope="col">
                    {human(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <th scope="row">{String(r[x])}</th>
                  {names.map((k, j) => (
                    <td key={j}>{String(r[k])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </figure>
  )
}
