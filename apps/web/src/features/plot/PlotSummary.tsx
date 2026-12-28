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
    <svg aria-hidden="true" width="29" height="10" className={'shrink-0 ' + color}>
      <path
        d="M2 5H27"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth={secondary ? 2 : 3}
        strokeDasharray={secondary ? '5 5' : undefined}
      />
    </svg>
  )
}

function Change({ diff }: { diff: number }) {
  const Trend = diff < 0 ? ArrowDownRight : ArrowUpRight
  const tone =
    diff > 0
      ? 'bg-gain-bg text-positive'
      : diff < 0
        ? 'bg-loss-bg text-negative'
        : 'bg-muted text-subtle'
  return (
    <span
      className={
        'inline-flex items-center gap-1 rounded-full px-2 py-1 font-semibold tabular-nums ' + tone
      }
    >
      {diff !== 0 && <Trend aria-hidden="true" size={15} />}
      {(diff > 0 ? '+' : '') + formatValue(diff, '%')}
    </span>
  )
}

type Props = { model: PlotModel; names: string[]; unit: string; externalTitle?: boolean }
export function PlotSummary({ model, names, unit, externalTitle }: Props) {
  const { heading, label, main, baseline, diff, bar } = model
  const compare = names[1]
  return (
    <figcaption className="flex flex-wrap items-center gap-x-5 gap-y-2.5 wrap-anywhere">
      <div
        className={
          externalTitle
            ? 'sr-only'
            : 'flex min-w-0 flex-wrap items-baseline gap-2.5 ' + (main !== null ? 'w-full' : '')
        }
      >
        <span className="text-[1.0625rem] font-semibold tracking-tight text-heading">{heading}</span>{' '}
        {main !== null && (
          <span className="border-l border-input pl-2.5 text-caption text-muted-foreground">
            {label}
          </span>
        )}
      </div>
      {main !== null && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1.5">
          <strong
            className="min-w-0 text-metric leading-tight font-semibold tracking-[-0.045em] text-heading"
            title={label + ' de ' + human(names[0])}
          >
            {formatValue(main, unit)}
          </strong>
          {baseline !== null && (
            <div
              className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-cell text-muted-foreground"
              title={label + ' de ' + human(compare) + ' (' + formatValue(baseline, unit) + ')'}
            >
              {diff !== null && <Change diff={diff} />}
              <span>
                {diff !== null ? 'par rapport à ' : ''}
                {human(compare)} ({formatValue(baseline, unit)})
              </span>
            </div>
          )}
        </div>
      )}
      <div
        className="ml-auto flex max-w-full flex-wrap items-center gap-x-5 gap-y-1.5 text-cell font-medium text-foreground @max-[545px]:ml-0"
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
