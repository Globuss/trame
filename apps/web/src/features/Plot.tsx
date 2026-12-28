import { memo, useEffect, useRef, useState, useId, useMemo, type PointerEvent } from 'react'
import { buildPlot, number, formatValue, human, type PlotProps } from './plot/model'
import { PlotSeries } from './plot/PlotSeries'
import { PlotSummary, Sample } from './plot/PlotSummary'

export function Plot({ config, rows, externalTitle = false }: PlotProps) {
  const { x, y, compare, unit } = config
  const id = useId().replaceAll(':', '')
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(640)
  const [hover, setHover] = useState<number>()
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(Math.max(185, e.contentRect.width)))
    if (box.current) observer.observe(box.current)
    return () => observer.disconnect()
  }, [])

  const model = useMemo(() => buildPlot({ config, rows }, width), [rows, config, width])
  const {
    heading,
    label,
    main,
    series,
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
  } = model
  const value = (n: number) => formatValue(n, unit)
  const active = hover !== undefined && hover >= 0 && hover < n ? hover : undefined
  const names = useMemo(() => [y, compare].filter(Boolean), [y, compare])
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
    <figure
      className={
        'bg-background px-6 pb-5 tabular-nums @max-[720px]:px-4 @max-[720px]:pb-4 print:break-inside-avoid ' +
        (externalTitle ? 'pt-0' : 'pt-5 @max-[720px]:pt-4')
      }
    >
      <PlotSummary model={model} names={names} unit={unit} externalTitle={externalTitle} />
      <div ref={box} className="relative mt-4">
        <span className="sr-only" id={id + '-help'}>
          Utilisez les flèches gauche et droite pour lire les valeurs. Échap ferme l’infobulle.
        </span>
        <svg
          className="block h-auto w-full cursor-crosshair touch-pan-y rounded-sm text-caption fill-muted-foreground @max-[545px]:text-[0.65625rem]"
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
              <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={0} x2={0} y1={top} y2={bottom}>
                <stop offset="0" stopColor="var(--color-chart)" stopOpacity=".20" />
                <stop offset="1" stopColor="var(--color-chart)" stopOpacity=".01" />
              </linearGradient>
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
                strokeOpacity={v === 0 ? '.35' : '1'}
                strokeDasharray={v === 0 ? undefined : '2 4'}
                strokeLinecap="round"
              />
              <text x={left - 11} y={Y(v) + 4} textAnchor="end">
                {number(v, true)}
              </text>
            </g>
          ))}
          {labelIndices.map((i) => (
            <g key={i}>
              <path d={'M' + X(i) + ' ' + bottom + 'v4'} stroke="var(--color-border)" />
              <text x={X(i)} y={h - 6} textAnchor="middle">
                {labels[i]}
              </text>
            </g>
          ))}
          <PlotSeries model={model} active={active} id={id} />
        </svg>
        <div aria-live="polite" aria-atomic="true" className="pointer-events-none print:hidden">
          {active !== undefined && (
            <div
              className={
                'absolute top-2.5 w-[min(11rem,100%)] rounded-lg border bg-popover/95 px-3 py-2 text-xs leading-relaxed wrap-anywhere text-popover-foreground shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-100 ' +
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
        <PlotTable heading={heading} unit={unit} x={x} names={names} rows={rows} />
      </div>
    </figure>
  )
}

// Le déplacement du pointeur ne doit pas reconstruire les 1 000 lignes accessibles.
const PlotTable = memo(function PlotTable({
  heading,
  unit,
  x,
  names,
  rows,
}: {
  heading: string
  unit: string
  x: string
  names: string[]
  rows: PlotProps['rows']
}) {
  return (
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
  )
})
