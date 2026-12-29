import { linkedFormat, linkedLabel } from '@trame/domain'
import { memo, type ReactNode } from 'react'
import * as ui from '@/components/ui/notebook'
import { FunctionSquare, History, Settings2, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FileButton } from '@/components/ui/file-button'
import { VisualToolbar } from './VisualToolbar'
import { OutputView } from '../OutputView'
import { SqlMutationSummary } from '../SqlMutationSummary'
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
    before.cell.view === after.cell.view &&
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
            : 'CSV, TSV, Parquet, Excel, JSON, JSON Lines, GeoJSON ou SQLite'}
        </p>
      </div>
    )
  }
  if (out) {
    if (out.error || cell.type === 'markdown' || (isData && editing && !reading)) return null
    const { mutation } = out
    const modified = mutation?.tableId === cell.id
    if (mutation?.writerId === cell.id) {
      return (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <SqlMutationSummary mutation={mutation} reading={reading} />
          {!reading && (
            <Button
              variant="outline"
              size="sm"
              aria-label={'Voir les versions de ' + mutation.tableName}
              onClick={() => actions.explore(mutation.tableId)}
            >
              <History /> Versions de la table
            </Button>
          )}
        </div>
      )
    }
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
        {out.view && !cell.view && ready ? (
          <p className="border-t px-4 py-2 text-cell wrap-anywhere text-subtle">
            <span className="font-medium text-heading">Aperçu automatique.</span> DuckDB recalcule la
            requête à la demande sur toutes les lignes.
          </p>
        ) : (
          (out.view || (cell.view && ready)) && (
            <p className="border-t px-4 py-2 text-cell wrap-anywhere text-subtle">
              Aperçu de la vue limité à 50 lignes.
              {!reading && ready && (
                <>
                  {' '}
                  Pour compter toutes les lignes dans une autre cellule SQL, tapez{' '}
                  <code className="text-heading">SELECT COUNT(*) FROM</code> puis choisissez{' '}
                  <code className="text-heading">@{cell.name}</code> dans les suggestions.
                </>
              )}
            </p>
          )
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
          onEdit={isData && !format && !modified && ready && !reading ? updateTable : undefined}
          onSql={reading || !ready || running ? undefined : onSql}
          onChart={reading || !ready || format || cell.view || out.view ? undefined : onChart}
        />
        {modified && !reading && (
          <div className="flex items-center gap-2 border-t px-4 py-2 text-xs text-subtle">
            {visual && (
              <Button
                size="sm"
                variant="ghost"
                className={ui.visualizeBtn}
                aria-label={'Voir les versions de ' + cell.name + ', version ' + mutation.revision}
                onClick={() => actions.explore(cell.id)}
              >
                <History /> v{mutation.revision}
              </Button>
            )}
            <span className="wrap-anywhere">
              Table modifiée par <code className="text-heading">{mutation.writerName}</code>. Relancer
              cette source rétablit ses données d’origine. « Tout exécuter » rejoue ensuite les
              écritures.
            </span>
          </div>
        )}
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
  if (
    !reading &&
    view.cell.type === 'python' &&
    !out.functions?.length &&
    /^def\s+[a-z]\w*\s*\(/m.test(view.cell.source)
  ) {
    const { interactive, environment } = view.session.snapshot()
    if (interactive) return null
    const supported = !environment || environment.pythonSessionFunctions
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-subtle">
        <span>
          Pour appeler une fonction avec ses imports depuis TypeScript ou JavaScript,{' '}
          {supported
            ? 'activez le mode interactif puis relancez Python.'
            : 'choisissez le navigateur ou Jupyter en mode interactif.'}
        </span>
        {supported && actions.showMode && (
          <Button size="sm" variant="ghost" onClick={actions.showMode}>
            <SlidersHorizontal />
            Mode de calcul
          </Button>
        )}
      </div>
    )
  }
  return out.functions?.map((fn) => (
    <div key={fn.name} className={ui.fnRow}>
      <div>
        <FunctionSquare size={15} />
        <code>
          {view.cell.type === 'rust' && view.cell.name + '.'}
          {fn.signature}
        </code>
        {!reading && out.publication && <span>Session Python</span>}
        {fn.documentation && <span>{fn.documentation}</span>}
      </div>
      {!reading && (
        <Button
          variant="ghost"
          size="sm"
          className={ui.visualizeBtn}
          onClick={() => actions.insertCall(fn.name)}
        >
          Utiliser en TypeScript
        </Button>
      )}
    </div>
  ))
}
