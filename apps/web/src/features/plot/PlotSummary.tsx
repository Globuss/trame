import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { human, formatValue, type PlotModel } from './model'

export function Sample({ bar, secondary }: { bar: boolean; secondary: boolean }) {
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

type Props = { model: PlotModel; names: string[]; unit: string }
export function PlotSummary({ model, names, unit }: Props) {
  const { heading, label, main, baseline, diff, bar } = model
  const compare = names[1]
  const Trend = diff !== null && diff < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <figcaption className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 wrap-anywhere">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <span className="text-[0.96875rem] font-semibold text-heading">{heading}</span>
          {main !== null && (
            <span className="border-l border-input pl-2.5 text-xs text-muted-foreground">{label}</span>
          )}
        </div>
        {main !== null && (
          <div className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
            <strong
              className="min-w-0 text-metric leading-tight font-semibold tracking-[-0.035em] text-heading"
              title={label + ' de ' + human(names[0])}
            >
              {formatValue(main, unit)}
            </strong>
            {baseline !== null && (
              <div
                className="mt-1 flex flex-wrap items-center gap-2 text-cell text-subtle"
                title={label + ' de ' + human(compare) + ' (' + formatValue(baseline, unit) + ')'}
              >
                {diff !== null && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-active px-1.5 py-0.5 font-semibold text-primary">
                    {diff !== 0 && <Trend aria-hidden="true" size={15} />}
                    {(diff >= 0 ? '+' : '') + formatValue(diff, '%')}
                  </span>
                )}
                <span>
                  {diff !== null ? 'par rapport à ' : ''}
                  {human(compare)} ({formatValue(baseline, unit)})
                </span>
              </div>
            )}
          </div>
        )}
      </div>
      <div
        className="flex max-w-full flex-wrap items-center gap-x-5 gap-y-1.5 pb-1 text-cell font-medium text-subtle @max-[545px]:pb-0"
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
  )
}
