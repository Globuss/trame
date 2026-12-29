import type { ReactNode } from 'react'
import { ChartColumn, ChartSpline, Info, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '../Common'
import { readable } from '../labels'
import { human, indicatorLabels } from '../plot/model'
import { readConfig } from './settings'
import { CellMenu } from './CellMenu'
import type { CellViewState } from './useCellView'

type Props = {
  view: CellViewState
  modes?: ReactNode
  dimensions?: string
}

export function VisualToolbar({ view, modes, dimensions }: Props) {
  const { cell, actions } = view
  const chart = cell.type === 'chart' ? readConfig(cell) : undefined
  const title = chart ? chart.title || human(chart.y) : readable(cell.name)
  const metric = chart && indicatorLabels[chart.indicator ?? 'sum']
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-6 @max-[400px]:gap-x-1 pt-4 pb-1 @max-[720px]:px-4 data-table:pb-3"
      data-table={!chart ? '' : undefined}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <button
          type="button"
          className="-ml-1 inline-flex min-h-8 min-w-0 items-center gap-2 rounded-md px-1 text-left text-[1.0625rem] @max-[400px]:text-[0.96875rem] font-semibold tracking-tight text-heading hover:bg-muted aria-expanded:bg-active aria-expanded:text-primary"
          {...view.settings.button}
          aria-label={'Configurer ' + cell.name}
          title={metric ? metric + ' de ' + chart.y : cell.name}
        >
          {!chart && <Table2 aria-hidden="true" size={18} className="text-subtle" />}
          <span className="wrap-anywhere">{title}</span>
        </button>
        {chart && view.inputs && (
          <IconButton
            className="-ml-3 size-6 text-muted-foreground @max-[460px]:hidden [&_svg]:size-3.5!"
            label={
              (metric ? metric + ' de ' + chart.y + '. ' : '') +
              'Données du graphique, source ' +
              view.inputs
            }
            onClick={actions.trace}
          >
            <Info />
          </IconButton>
        )}
        {chart && metric && chart.indicator !== 'sum' && (
          <span className="text-caption text-subtle">{metric}</span>
        )}
        {dimensions && (
          <span className="text-cell text-muted-foreground tabular-nums">
            {dimensions}
            {cell.type === 'data' && !view.out?.mutation && ' dans le carnet'}
          </span>
        )}
      </div>
      <div className="ml-auto flex min-w-0 items-center gap-2 @max-[400px]:gap-1">
        {chart ? (
          <div
            className="flex gap-0.5 rounded-lg bg-paper p-0.5"
            role="group"
            aria-label="Type de graphique"
          >
            {(['line', 'bar'] as const).map((kind) => {
              const Icon = kind === 'line' ? ChartSpline : ChartColumn
              const label = kind === 'line' ? 'Courbe' : 'Barres'
              return (
                <Button
                  key={kind}
                  size="sm"
                  variant="ghost"
                  aria-label={label}
                  title={label}
                  aria-pressed={chart.kind === kind}
                  className="h-7 text-caption text-subtle aria-pressed:bg-background aria-pressed:text-heading aria-pressed:shadow-control @max-[545px]:w-8 @max-[545px]:px-0!"
                  onClick={() => actions.chooseChartKind(kind)}
                >
                  <Icon className="size-3.5!" />
                  <span className="@max-[545px]:hidden">{label}</span>
                </Button>
              )
            })}
          </div>
        ) : (
          modes
        )}
        <CellMenu view={view} compact />
      </div>
    </div>
  )
}
