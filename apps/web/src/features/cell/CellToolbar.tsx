import { linkedLabel } from '@trame/domain'
import { shortcutText } from '@/lib/shortcuts'
import type { ReactNode } from 'react'
import {
  Braces,
  ChartColumn,
  ChartSpline,
  Check,
  ChevronDown,
  Eye,
  GitFork,
  LoaderCircle,
  IndentIncrease,
  Play,
  Settings2,
  Square,
  FileInput,
} from 'lucide-react'
import { types } from '@/lib/templates'
import { Button } from '@/components/ui/button'
import { Glyph, IconButton } from '../Common'
import { sqlEngines } from '../QueryDialog'
import { readConfig } from './settings'
import type { CellViewState } from './useCellView'

export function CellToolbar({ view, children }: { view: CellViewState; children: ReactNode }) {
  const { cell, autoFocus, editing, collapsed, executing, running, out, ready, inputs, actions } = view
  const {
    run,
    stop,
    explore,
    trace,
    replace,
    chooseChartKind,
    toggleDataEditor,
    finishEditing,
    toggleCollapse,
  } = actions
  const isMd = cell.type === 'markdown',
    isData = cell.type === 'data',
    isChart = cell.type === 'chart'
  const isParam = cell.type === 'parameter'
  const format = cell.lakeId ? 'Table' : linkedLabel(cell)
  const kind = isChart ? readConfig(cell).kind : undefined
  return (
    <div className="flex h-11 items-center gap-1.5 border-b bg-background animate-in fade-in duration-150 ease-paper px-2.5 text-xs last:border-0 @max-[545px]:gap-1 @max-[545px]:px-1.5">
      {!isMd && !isParam && !view.blocker && (
        <IconButton
          className="size-7 rounded-md text-primary hover:bg-active hover:text-primary [&>svg]:size-3.5!"
          disabled={!!running && !executing}
          label={executing ? 'Arrêter' : 'Exécuter ' + cell.name + ' (' + shortcutText('cell') + ')'}
          onClick={executing ? stop : run}
        >
          {executing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
        </IconButton>
      )}
      <button
        className="group/settings flex h-8 min-w-0 items-center gap-2 rounded-md px-1.5 text-cell font-semibold whitespace-nowrap text-heading transition-colors hover:bg-paper focus-visible:bg-paper aria-expanded:bg-active aria-expanded:text-primary @max-[545px]:gap-1 @max-[545px]:px-1 @max-[545px]:text-xs @max-[375px]:[&>svg:first-child]:hidden"
        {...view.settings.button}
        aria-label={'Configurer ' + cell.name}
        aria-description={
          cell.type === 'sql' ? 'Moteur SQL ' + sqlEngines[cell.engine ?? 'sqlite'] : undefined
        }
      >
        <Glyph type={cell.type} />
        {isMd && autoFocus ? 'Texte' : cell.view ? 'Vue SQL' : (format ?? types[cell.type])}
        {cell.type === 'sql' && (
          <span className="shrink-0 text-caption font-normal text-muted-foreground">
            {sqlEngines[cell.engine ?? 'sqlite']}
          </span>
        )}
        <span className="ml-0.5 truncate border-l border-input pl-2.5 font-mono text-xs font-normal text-subtle @max-[545px]:hidden">
          {cell.name}
        </span>
        <Settings2
          className="text-muted-foreground transition-colors group-hover/settings:text-primary group-aria-expanded/settings:text-primary @max-[545px]:hidden"
          size={14}
        />
      </button>
      <div className="ml-auto flex items-center gap-px @max-[545px]:gap-0 [&_button[data-size=icon-sm]]:size-7.5 @max-[545px]:[&_button[data-size=icon-sm]]:size-7">
        {!isMd && out?.revision && (
          <button
            className="mr-1 min-h-7 rounded-md px-1.5 font-mono text-caption text-muted-foreground hover:bg-active hover:text-primary focus-visible:bg-active @max-[545px]:mr-0 @max-[545px]:px-1"
            aria-label={
              'Voir les versions de ' +
              cell.name +
              ', version ' +
              (cell.lakeId && out.lake ? out.lake.version : out.revision)
            }
            title={out.view ? 'Historique des aperçus' : 'Historique du résultat'}
            onClick={() => explore(cell.id)}
          >
            v{cell.lakeId && out.lake ? out.lake.version : out.revision}
          </button>
        )}
        {executing ? (
          <LoaderCircle className="animate-spin size-4 text-primary" />
        ) : out?.stale ? (
          <span className="mr-1 text-xs text-warning @max-[545px]:text-caption">À relancer</span>
        ) : (
          out &&
          ready &&
          !isParam &&
          !isData &&
          !isChart && (
            <span className="mr-2 flex items-center gap-1 text-caption whitespace-nowrap text-primary tabular-nums @max-[545px]:hidden">
              <Check size={14} />
              {out.ms > 0 ? out.ms + ' ms' : '< 1 ms'}
            </span>
          )
        )}
        {view.formatting.supported && !collapsed && (!isData || editing) && (
          <IconButton
            label={'Formater ' + cell.name}
            shortcut="format"
            className="@min-[680px]:w-auto! @min-[680px]:gap-1.5 @min-[680px]:px-2"
            disabled={!view.formatting.available}
            onClick={view.formatting.format}
          >
            {view.formatting.busy ? (
              <LoaderCircle className="motion-safe:animate-spin" />
            ) : (
              <IndentIncrease />
            )}
            <span className="text-xs @max-[680px]:hidden">Formater</span>
          </IconButton>
        )}
        {isChart && (
          <div
            className="mr-1 flex gap-0.5 border-r pr-2 @max-[545px]:pr-1"
            role="group"
            aria-label="Type de graphique"
          >
            {(['line', 'bar'] as const).map((k) => (
              <IconButton
                key={k}
                label={k === 'line' ? 'Courbe' : 'Barres'}
                pressed={kind === k}
                onClick={() => chooseChartKind(k)}
              >
                {k === 'line' ? <ChartSpline /> : <ChartColumn />}
              </IconButton>
            ))}
          </div>
        )}
        {isData && !cell.lakeId && (
          <>
            <IconButton label="Remplacer les données" disabled={!!cell.disabled} onClick={replace}>
              <FileInput />
            </IconButton>
            {!format && (
              <IconButton
                label={editing ? 'Aperçu' : 'Modifier les données JSON'}
                onClick={toggleDataEditor}
              >
                {editing ? <Eye /> : <Braces />}
              </IconButton>
            )}
          </>
        )}
        {isChart && (
          <IconButton
            className={
              inputs ? '@min-[720px]:w-auto! @min-[720px]:gap-1.5 @min-[720px]:px-1.5' : undefined
            }
            label={inputs ? 'Données du graphique, source ' + inputs : 'Voir les dépendances'}
            onClick={trace}
          >
            <GitFork />
            {inputs && (
              <span className="max-w-28 truncate pr-1 font-mono text-xs @max-[720px]:hidden">
                {inputs}
              </span>
            )}
          </IconButton>
        )}
        {isMd ? (
          <Button variant="outline" size="sm" className="mr-2" onClick={finishEditing}>
            <Check />
            Terminer
          </Button>
        ) : (
          <IconButton
            expanded={!collapsed}
            label={collapsed ? 'Déplier' : 'Replier'}
            onClick={toggleCollapse}
          >
            <ChevronDown
              className={
                collapsed
                  ? '-rotate-90 transition-transform duration-200'
                  : 'transition-transform duration-200'
              }
            />
          </IconButton>
        )}
        {children}
      </div>
    </div>
  )
}
