import { readable } from './labels'
import { Disclosure } from '@/components/ui/disclosure'
import { types } from '@/lib/templates'
import { ParameterField, ParameterSettings } from './Parameter'
import { CellEditor, NotePreview } from './cell/CellEditor'
import { CellMenu } from './cell/CellMenu'
import { CellToolbar } from './cell/CellToolbar'
import { CellOutput, PublishedFunctions } from './cell/CellOutput'
import { LinkedFunctions, DependencySummary } from './cell/CellConnections'
import { CellSettings } from './cell/CellSettings'
import { useCellView, type CellViewProps } from './cell/useCellView'

export function CellView(props: CellViewProps) {
  const view = useCellView(props)
  const { cell, reading, editing, collapsed, executing, actions } = view
  const isParam = cell.type === 'parameter'
  const isChart = cell.type === 'chart'
  const menu = <CellMenu view={view} />
  const settings =
    view.settings &&
    (isParam ? (
      <ParameterSettings cell={cell} session={props.session} close={actions.closeSettings} />
    ) : (
      <CellSettings
        cell={cell}
        doc={view.doc}
        results={view.results}
        save={actions.saveSettings}
        onClose={actions.closeSettings}
      />
    ))
  if (cell.type === 'markdown' && (!editing || reading)) {
    return (
      <NotePreview view={view} menu={menu}>
        {settings}
      </NotePreview>
    )
  }

  return (
    <article
      aria-busy={executing}
      className="overflow-clip rounded-lg border bg-background shadow-cell transition-[border-color,box-shadow] duration-150 hover:border-input focus-within:border-ring/70 focus-within:ring-2 focus-within:ring-active aria-busy:border-ring"
      aria-label={types[cell.type] + ' ' + cell.name}
    >
      {!reading && <CellToolbar view={view}>{menu}</CellToolbar>}
      {reading && !isParam && !isChart && (
        <div className="animate-in fade-in duration-150 px-4 pt-3.5 pb-2 text-[0.96875rem] font-semibold text-heading wrap-anywhere">
          {readable(cell.name)}
        </div>
      )}
      <Disclosure open={reading || !collapsed}>
        {isParam ? (
          <ParameterField cell={cell} session={props.session} disabled={reading} />
        ) : (
          <>
            {!reading && <LinkedFunctions view={view} />}
            {!reading && !isChart && (cell.type !== 'data' || editing) && <CellEditor view={view} />}
            <CellOutput view={view} />
            <PublishedFunctions view={view} />
            {!reading && <DependencySummary view={view} />}
          </>
        )}
      </Disclosure>
      {settings}
    </article>
  )
}
