import type { PlotModel } from './model'
type Props = { model: PlotModel; active?: number; id: string }
export function PlotSeries({ model, active, id }: Props) {
  const { bar, paths, X, Y, n, span, top, bottom, series, showEnds, lastLabels } = model
  const kind = bar ? 'bar' : 'line'
  const primary = 'var(--color-chart)',
    secondary = 'var(--color-comparison)'
  return (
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
                  rx="2"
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
              strokeWidth={k ? 2 : 2.75}
              strokeDasharray={k ? '6 5' : undefined}
            />
            {showEnds && (
              <text
                aria-hidden="true"
                x={X(n - 1) + 12}
                y={Y(arr[n - 1]) + 4}
                className={k ? 'fill-keyword font-medium' : 'fill-primary font-semibold'}
              >
                {lastLabels[k]}
              </text>
            )}
            {arr.map(
              (v, i) =>
                (i === n - 1 || i === active || (!k && n <= 20 && span >= 28)) && (
                  <circle
                    key={i}
                    className="transition-[fill,stroke] duration-150"
                    cx={X(i)}
                    cy={Y(v)}
                    fill={i === active || i === n - 1 ? color : 'var(--color-background)'}
                    r={i === active ? 5 : i === n - 1 ? 4.5 : 3.25}
                    stroke={i === active || i === n - 1 ? 'var(--color-background)' : color}
                    strokeWidth="1.75"
                  />
                ),
            )}
          </g>
        )
      })}
    </g>
  )
}
