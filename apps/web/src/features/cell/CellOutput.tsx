import { linkedFormat, linkedLabel } from '@trame/domain'
import { memo, type ReactNode } from 'react'
import * as ui from '@/components/ui/notebook'
import { FunctionSquare, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FileButton } from '@/components/ui/file-button'
import { VisualToolbar } from './VisualToolbar'
import { OutputView } from '../OutputView'
import type { CellViewState } from './useCellView'

// Une frappe change la source du calcul, pas les lignes de sa dernière sortie.
// Conserver aussi le tri et la page pendant que la requête est modifiée.
const RenderedOutput = memo(
  OutputView,
  (before, after) =>
    before.output.stale === true &&
    before.output === after.output &&
    before.reading === after.reading &&
    before.cell.name === after.cell.name &&
    before.cell.type === after.cell.type &&
    linkedFormat(before.cell) === linkedFormat(after.cell) &&
    before.onEdit === after.onEdit &&
    before.onSql === after.onSql &&
    before.onChart === after.onChart,
)

const placeholder =
  'grid min-h-27 place-items-center text-ui text-muted-foreground [&_button]:h-auto [&_button]:max-w-full [&_button]:wrap-anywhere [&_button]:whitespace-normal'

export function CellOutput({
  view,
  visual,
  children,
}: {
  view: CellViewState
  visual?: boolean
  children?: ReactNode
}) {
  const { cell, reading, hasData, editing, out, ready, running, actions } = view
  const { replace, updateTable, onSql, onChart } = actions
  const isData = cell.type === 'data'
  const isChart = cell.type === 'chart'
  const format = linkedLabel(cell)
  if (out?.stale && reading) {
    return (
      <p className="mr-1 text-xs text-warning @max-[545px]:text-caption px-4 py-3">
        Résultat à actualiser
      </p>
    )
  }
  if (isData && !hasData && !editing && !reading) {
    return (
      <div className="flex min-h-27 flex-col items-center justify-center gap-2 bg-editor p-4 text-center">
        <FileButton onClick={replace}>
          {format ? 'Relier un fichier ' + format + ' pour ' : 'Charger un fichier pour '}
          {cell.name}
        </FileButton>
        <p className="text-xs text-muted-foreground">
          {format
            ? 'Aperçu de 50 lignes maximum'
            : 'CSV, TSV, Excel, JSON, JSON Lines, GeoJSON ou SQLite'}
        </p>
      </div>
    )
  }
  if (out) {
    if (out.error || cell.type === 'markdown' || (isData && editing && !reading)) return null
    return (
      <>
        {format && ready && (
          <p className={ui.muted + ' ' + 'px-4 py-2'}>
            Aperçu de 50 lignes maximum. DuckDB interroge le fichier complet.{' '}
            {view.isolated
              ? 'Le serveur local reçoit le fichier complet dès l’aperçu.'
              : 'Le fichier reste lié à cet onglet.'}
          </p>
        )}
        <RenderedOutput
          output={out}
          reading={reading}
          renderHeader={
            visual
              ? (modes, dimensions) => (
                  <>
                    <VisualToolbar view={view} modes={modes} dimensions={dimensions} />
                    {children}
                  </>
                )
              : undefined
          }
          cell={cell}
          onEdit={isData && !format && ready && !reading ? updateTable : undefined}
          onSql={reading || !ready || running ? undefined : onSql}
          onChart={reading || !ready || format ? undefined : onChart}
        />
      </>
    )
  }
  if (!reading && (isChart ? view.settings.open : !isData || editing)) return null
  return (
    <div className={placeholder}>
      {isChart && !reading ? (
        <Button
          variant="outline"
          size="sm"
          {...view.settings.state}
          onClick={(event) => view.settings.toggle(event.currentTarget)}
        >
          <Settings2 />
          Configurer le graphique
        </Button>
      ) : (
        <span>Aucun résultat. Lancez le calcul.</span>
      )}
    </div>
  )
}

export function PublishedFunctions({ view }: { view: CellViewState }) {
  const { out, ready, reading, actions } = view
  if (!ready || !out) return null
  return out.functions?.map((fn) => (
    <div key={fn.name} className={ui.fnRow}>
      <div>
        <FunctionSquare size={15} />
        <code>
          {view.cell.type === 'rust' && view.cell.name + '.'}
          {fn.signature}
        </code>
        {fn.documentation && <span>{fn.documentation}</span>}
      </div>
      {!reading && (
        <Button
          variant="ghost"
          size="sm"
          className={ui.visualizeBtn}
          onClick={() => actions.useFunction(fn.name)}
        >
          Utiliser en TypeScript
        </Button>
      )}
    </div>
  ))
}
