import { linkedFormat, linkedLabel } from '@trame/domain'
import { memo, type ReactNode } from 'react'
import * as ui from '@/components/ui/notebook'
import { FunctionSquare, History, Settings2, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FileButton } from '@/components/ui/file-button'
import { QualityResult } from '../quality/QualityResult'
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
    before.application === after.application &&
    before.onQuality === after.onQuality &&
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
  const { cell, reading, application, hasData, editing, out, ready, running, actions } = view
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
    if (cell.type === 'quality')
      return (
        <QualityResult
          cell={cell}
          output={out}
          sourceName={view.inputs}
          key={String(out.revision) + '/' + application}
          loadAnomalies={
            ready && !running
              ? (signal) => view.session.inspectAnomalies(cell.id, out, signal)
              : undefined
          }
          onInspect={reading || !ready || running ? undefined : actions.inspectQuality}
        />
      )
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
              aria-label={'Voir les résultats de ' + mutation.tableName}
              onClick={() => actions.explore(mutation.tableId)}
            >
              <History /> Résultats de la table
            </Button>
          )}
        </div>
      )
    }
    return (
      <>
        {!application && out.lake && ready && (
          <p className={ui.muted + ' px-4 py-2 tabular-nums'}>
            <span className="font-medium text-heading">
              {isData ? 'Table versionnée' : 'Source du calcul'} v{out.lake.version}
            </span>{' '}
            {out.lake.total.toLocaleString('fr-FR')} {out.lake.total === 1 ? 'ligne' : 'lignes'} dans la
            table
          </p>
        )}
        {!application && format && ready && !out.lake && (
          <p className={ui.muted + ' px-4 py-2'}>
            <span className="font-medium text-heading">Fichier lié.</span> Les calculs utilisent tout le
            fichier.{' '}
            {!reading &&
              (view.isolated
                ? 'Le serveur local le reçoit dès l’aperçu.'
                : 'Reliez-le à chaque réouverture du carnet.')}
          </p>
        )}
        {application && (out.view || cell.view) && (
          <p className="px-4 py-2 text-xs text-subtle">
            Aperçu du tableau. Les calculs utilisent toutes les lignes.
          </p>
        )}
        {!application && (out.view || (cell.view && ready)) && (
          <p className="border-t px-4 py-2 text-cell wrap-anywhere text-subtle">
            <span className="font-medium text-heading">
              {!cell.view && ready ? 'Aperçu automatique.' : 'Aperçu de la vue.'}
            </span>{' '}
            {ready && 'Les calculs SQL relisent toutes les lignes à la demande.'}
            {ready &&
              !reading &&
              (cell.view && !out.lake && view.isolated
                ? ' En Python avec Podman, insérez @' + cell.name + ' pour lire la vue complète.'
                : ' Pour les compter, choisissez « Interroger en SQL » puis « Nombre de lignes ».')}
          </p>
        )}
        <RenderedOutput
          output={out}
          reading={reading}
          application={application}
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
          onQuality={reading || !ready || running ? undefined : actions.onQuality}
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
                aria-label={'Voir les résultats de ' + cell.name + ', résultat n° ' + mutation.revision}
                onClick={() => actions.explore(cell.id)}
              >
                <History /> Résultat n° {mutation.revision}
              </Button>
            )}
            <span className="wrap-anywhere">
              Table modifiée par <code className="text-heading">{mutation.writerName}</code> pour cette
              session. Relancer cette source rétablit ses données d’origine. « Tout exécuter » rejoue
              ensuite les écritures.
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
  if (view.application || !ready || !out) return null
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
