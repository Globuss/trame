import { linkedFormat } from '@trame/domain'
import { ExecutionNotice } from './cell/ExecutionNotice'
import { readable } from './labels'
import { Disclosure } from '@/components/ui/disclosure'
import { types } from '@/lib/templates'
import { ParameterField, ParameterSettings } from './Parameter'
import { CellEditor, NotePreview } from './cell/CellEditor'
import { CellMenu } from './cell/CellMenu'
import { CellToolbar } from './cell/CellToolbar'
import { CalculationError } from './cell/CalculationError'
import { CellOutput, PublishedFunctions } from './cell/CellOutput'
import { QualityEditor } from './quality/QualityEditor'
import { LakeTable } from './lake/LakeTable'
import { LinkedFunctions, DependencySummary } from './cell/CellConnections'
import { CellSettings } from './cell/CellSettings'
import { useCellView, type CellViewProps } from './cell/useCellView'

export function CellView(props: CellViewProps) {
  const view = useCellView(props)
  const { cell, reading, editing, collapsed, executing, actions } = view
  if (reading && view.blocker) return null
  const isParam = cell.type === 'parameter'
  const isChart = cell.type === 'chart'
  const visual =
    !reading &&
    !collapsed &&
    !editing &&
    view.ready &&
    !executing &&
    (isChart || (cell.type === 'data' && !linkedFormat(cell) && view.hasData))
  const menu = <CellMenu view={view} />
  const settings = !reading && (
    <Disclosure id={view.settings.id} open={view.settings.open}>
      {isParam ? (
        <ParameterSettings
          cell={cell}
          session={props.session}
          save={actions.saveSettings}
          close={view.settings.close}
        />
      ) : (
        <CellSettings
          cell={cell}
          session={props.session}
          save={actions.saveSettings}
          onClose={view.settings.close}
        />
      )}
    </Disclosure>
  )
  if (cell.type === 'markdown' && (!editing || reading)) {
    return (
      <NotePreview view={view} menu={menu}>
        <ExecutionNotice view={view} />
        {settings}
      </NotePreview>
    )
  }

  return (
    <article
      aria-busy={executing}
      className="overflow-clip rounded-xl border bg-background shadow-cell transition-[border-color,box-shadow] duration-150 hover:border-input focus-within:border-ring/70 focus-within:ring-2 focus-within:ring-active aria-busy:border-ring"
      aria-label={view.application ? readable(cell.name) : types[cell.type] + ' ' + cell.name}
    >
      {!reading && !visual && <CellToolbar view={view}>{menu}</CellToolbar>}
      <ExecutionNotice view={view} />
      {!visual && settings}
      {reading && !isParam && !isChart && (
        <div className="animate-in fade-in duration-150 px-6 pt-5 pb-2 text-[1.0625rem] font-semibold tracking-tight text-heading wrap-anywhere @max-[720px]:px-4">
          {readable(cell.name)}
        </div>
      )}
      <Disclosure open={reading || (!collapsed && !(isParam && view.settings.open))}>
        {isParam ? (
          <ParameterField cell={cell} session={props.session} disabled={reading || !!cell.disabled} />
        ) : (
          <>
            {!reading && <LinkedFunctions view={view} />}
            {!reading && cell.type === 'quality' && (
              <QualityEditor
                cell={cell}
                cells={props.doc.cells}
                results={props.results}
                onUpdate={actions.saveQuality}
              />
            )}
            {!reading && !isChart && cell.type !== 'quality' && (cell.type !== 'data' || editing) && (
              <CellEditor view={view} />
            )}
            {!view.blocker && (
              <CellOutput view={view} visual={visual}>
                {visual && settings}
              </CellOutput>
            )}
            {!view.blocker && linkedFormat(cell) && <LakeTable view={view} />}
            <PublishedFunctions view={view} />
            {!reading && <DependencySummary view={view} />}
          </>
        )}
      </Disclosure>
      {view.out?.error && (
        <CalculationError
          output={view.out}
          reading={reading}
          application={view.application}
          onEnableView={
            !view.running && cell.engine === 'duckdb' && !cell.view
              ? () => actions.enableView(actions.run)
              : undefined
          }
        />
      )}
    </article>
  )
}
