import { ariaShortcut, shortcutText } from '@/lib/shortcuts'
import { memo } from 'react'
import type { Cell } from '@trame/domain'
import { readable } from '@/features/labels'
import { CircleHelp, History, Search, LoaderCircle, PanelLeft, Plus, ShieldCheck } from 'lucide-react'
import * as ui from '@/components/ui/notebook'
import { FileButton } from '@/components/ui/file-button'
import { IconButton, Glyph } from '@/features/Common'
import { RunnerControl } from '@/runners/RunnerControl'
import { BookList } from './BookList'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'
import type { FileImport } from './useFileImport'

type Props = { navigation: Navigation; workspace: Workspace; files: FileImport }

export function Sidebar({ navigation, workspace, files }: Props) {
  const { side, toggleSide, active, jump, togglePanel, panel, setOverlay, appMode } = navigation
  const { state, session } = workspace
  const { doc } = state
  const { busy, askImport } = files
  return (
    <>
      <button
        tabIndex={-1}
        className="fixed inset-0 z-35 hidden bg-heading/25 opacity-0 transition-opacity duration-200 data-open:opacity-100 not-data-open:pointer-events-none max-[861px]:block"
        data-open={side ? '' : undefined}
        inert={!side}
        aria-hidden="true"
        aria-label="Masquer la navigation"
        onClick={() => toggleSide(false)}
      />
      <div
        data-open={side ? '' : undefined}
        inert={!side}
        aria-hidden={!side}
        className="group/nav relative w-0 shrink-0 overflow-hidden transition-[width] duration-200 ease-paper [--nav:15.75rem] data-open:w-(--nav) max-[1181px]:[--nav:14rem] max-[861px]:fixed max-[861px]:inset-y-0 max-[861px]:left-0 max-[861px]:z-40 max-[861px]:[--nav:min(17rem,85vw)]"
      >
        <aside
          className="absolute inset-y-0 right-0 flex w-(--nav) flex-col overflow-y-auto overscroll-contain border-r border-sidebar-line bg-sidebar px-3.5 text-ui text-sidebar-foreground opacity-0 transition-opacity duration-200 ease-paper group-data-open/nav:opacity-100 max-[1181px]:px-2.5 [&_button:focus-visible]:outline-sidebar-accent [&_h2]:mx-2.5 [&_h2]:mb-1.5 [&_h2]:flex [&_h2]:items-center [&_h2]:justify-between [&_h2]:text-caption [&_h2]:font-semibold [&_h2]:text-sidebar-label [&_h2_span]:tabular-nums [&_h2_span]:font-medium"
          aria-label="Espace de travail"
        >
          <div className="flex h-16 shrink-0 items-center gap-2 pr-1 pl-2 text-[1.4rem] font-bold tracking-[-0.055em] text-heading">
            <img src="/trame.svg" width="30" height="30" alt="" />
            Trame
            <IconButton
              className={ui.navIcon + ' ml-auto'}
              label="Réduire la navigation"
              onClick={() => toggleSide(false)}
            >
              <PanelLeft />
            </IconButton>
          </div>
          <div className="space-y-0.5 pt-1 [@media(max-height:760px)]:pt-0">
            <button
              type="button"
              className="mb-2 flex h-9 w-full items-center gap-2.5 rounded-lg border border-sidebar-line bg-background px-2.5 text-cell text-muted-foreground shadow-control hover:border-input hover:text-heading"
              onClick={() => setOverlay('commands')}
              aria-label="Commandes"
              aria-keyshortcuts={ariaShortcut('commands')}
              aria-haspopup="dialog"
            >
              <Search size={16} aria-hidden="true" />
              Rechercher
              <kbd
                aria-hidden="true"
                className="ml-auto bg-paper px-1.5 font-sans text-xs font-medium text-sidebar-label"
              >
                {shortcutText('commands')}
              </kbd>
            </button>
            <button type="button" className={ui.navAction} onClick={() => setOverlay('new')}>
              <Plus aria-hidden="true" className="size-4.5!" />
              Nouveau carnet
            </button>
            <FileButton
              variant="ghost"
              className={ui.navAction + ' justify-start hover:bg-sidebar-hover!'}
              size="default"
              onClick={() => askImport()}
              busy={busy}
            >
              Importer un fichier
            </FileButton>
          </div>
          <div className="mt-5 mb-2 -mx-1 [@media(max-height:760px)]:mt-3 min-h-24 flex-1 overflow-auto overscroll-contain px-1 [scrollbar-width:thin]">
            <BookList workspace={workspace} rename={() => setOverlay('rename')} />
            <nav
              className="mt-5 [@media(max-height:760px)]:mt-3 [&_button]:min-h-8 [&_button]:py-1 [&_button]:text-cell [&_button]:font-normal"
              aria-label="Cellules du carnet"
            >
              <h2>Dans ce carnet</h2>
              {doc.cells.map((c, i) => (
                <OutlineItem
                  key={c.id}
                  name={c.name}
                  id={c.id}
                  index={i}
                  type={c.type}
                  active={active === c.id}
                  stale={state.results[c.id]?.stale}
                  running={state.running === c.id}
                  jump={jump}
                />
              ))}
              {!doc.cells.length && <p className="pl-2 text-sidebar-label">Aucune cellule</p>}
            </nav>
          </div>
          <footer className="border-t border-sidebar-line pt-2.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] text-cell">
            {!appMode && <RunnerControl session={session} />}
            <button
              onClick={() => togglePanel('journal')}
              className={ui.navAction}
              aria-pressed={panel?.type === 'journal'}
            >
              <History />
              Journal d’activité
            </button>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setOverlay('privacy')}
                className={ui.navAction}
                title="Confidentialité et stockage"
              >
                <ShieldCheck className="text-positive!" />
                Session locale
              </button>
              <IconButton className={ui.navIcon} label="Guide rapide" onClick={() => setOverlay('help')}>
                <CircleHelp />
              </IconButton>
            </div>
          </footer>
        </aside>
      </div>
    </>
  )
}

type OutlineProps = Pick<Cell, 'id' | 'name' | 'type'> & {
  index: number
  active: boolean
  stale?: boolean
  running: boolean
  jump: Navigation['jump']
}

const OutlineItem = memo(function OutlineItem({
  id,
  name,
  type,
  index,
  active,
  stale,
  running,
  jump,
}: OutlineProps) {
  return (
    <button
      className={ui.navAction}
      aria-current={active ? 'location' : undefined}
      onClick={() => jump(id)}
    >
      <Glyph type={type} inSidebar />
      <span className="truncate" title={'Cellule ' + (index + 1) + ', ' + name}>
        {readable(name)}
      </span>
      {stale ? (
        <span
          className="ml-auto size-2 shrink-0 rotate-45 rounded-xs bg-sidebar-warning"
          role="img"
          aria-label="À relancer"
          title="À relancer"
        />
      ) : running ? (
        <LoaderCircle className="animate-spin ml-auto" />
      ) : null}
    </button>
  )
})
