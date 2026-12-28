import { ariaShortcut, shortcutText } from '@/lib/shortcuts'
import { memo } from 'react'
import type { Cell } from '@trame/domain'
import { readable } from '@/features/labels'
import { CircleHelp, Clock3, Search, LoaderCircle, PanelLeft, Plus, ShieldCheck } from 'lucide-react'
import * as ui from '@/components/ui/notebook'
import { Button } from '@/components/ui/button'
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
        className="group/nav relative w-0 shrink-0 overflow-hidden transition-[width] duration-200 ease-paper [--nav:15.5rem] data-open:w-(--nav) max-[1181px]:[--nav:14rem] max-[861px]:fixed max-[861px]:inset-y-0 max-[861px]:left-0 max-[861px]:z-40 max-[861px]:[--nav:min(17rem,85vw)]"
      >
        <aside
          className="absolute inset-y-0 right-0 flex w-(--nav) flex-col overflow-y-auto overscroll-contain bg-sidebar px-3 text-ui text-sidebar-foreground opacity-0 transition-opacity duration-200 ease-paper group-data-open/nav:opacity-100 max-[1181px]:px-2.5 [&_button:focus-visible]:outline-sidebar-accent [&_h2]:mx-2.5 [&_h2]:mb-2 [&_h2]:flex [&_h2]:items-center [&_h2]:justify-between [&_h2]:text-[0.6875rem] [&_h2]:font-semibold [&_h2]:tracking-[0.1em] [&_h2]:text-sidebar-label [&_h2]:uppercase [&_h2_span]:tabular-nums [&_h2_span]:font-medium"
          aria-label="Espace de travail"
        >
          <div className="flex h-15 shrink-0 items-center gap-2.5 pr-1 pl-2 text-2xl font-[650] tracking-[-0.035em] text-background">
            <img src="/trame.svg" width="28" height="28" alt="" />
            Trame
            <IconButton
              className={ui.navIcon + ' ml-auto'}
              label="Réduire la navigation"
              onClick={() => toggleSide(false)}
            >
              <PanelLeft />
            </IconButton>
          </div>
          <div className="px-0.5 pt-2">
            <Button
              variant="outline"
              className="mb-1 w-full justify-start gap-2.5 border-sidebar-line bg-sidebar-hover text-background hover:border-sidebar-label/40 hover:bg-sidebar-line [&_svg]:text-sidebar-accent"
              onClick={() => setOverlay('new')}
            >
              <Plus size={18} />
              Nouveau carnet
            </Button>
            <FileButton
              className="mt-1 w-full justify-start gap-2.5 border-sidebar-line bg-sidebar text-sidebar-foreground hover:border-sidebar-label/40 hover:bg-sidebar-hover focus-visible:ring-sidebar-accent focus-visible:ring-offset-sidebar [&_svg]:text-sidebar-accent"
              size="default"
              onClick={() => askImport()}
              busy={busy}
            >
              Importer un fichier
            </FileButton>
            <button
              type="button"
              className={ui.navAction}
              onClick={() => setOverlay('commands')}
              aria-keyshortcuts={ariaShortcut('commands')}
              aria-haspopup="dialog"
            >
              <Search aria-hidden="true" /> Commandes
              <kbd
                aria-hidden="true"
                className="ml-auto bg-sidebar-hover px-1.5 font-sans text-sidebar-label"
              >
                {shortcutText('commands')}
              </kbd>
            </button>
          </div>
          <div className="mt-5 mb-2 -mx-1 min-h-24 flex-1 overflow-auto overscroll-contain px-1 [scrollbar-width:thin]">
            <BookList workspace={workspace} rename={() => setOverlay('rename')} />
            <nav
              className="mt-4 border-t border-sidebar-line pt-4 [&_button]:min-h-8 [&_button]:py-1 [&_button]:text-cell [&_button]:font-normal"
              aria-label="Cellules du carnet"
            >
              <h2>
                Sommaire <span>{doc.cells.length}</span>
              </h2>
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
          <footer className="border-t border-sidebar-line pt-2 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
            {!appMode && <RunnerControl session={session} />}
            <button
              onClick={() => togglePanel('journal')}
              className={ui.navAction}
              aria-pressed={panel?.type === 'journal'}
            >
              <Clock3 />
              Journal d’activité
            </button>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setOverlay('privacy')}
                className={ui.navAction}
                title="Confidentialité et stockage"
              >
                <ShieldCheck />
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
      <span className="font-mono text-[0.6875rem] tabular-nums text-sidebar-label" aria-hidden="true">
        {String(index + 1).padStart(2, '0')}
      </span>
      <Glyph type={type} inSidebar />
      <span className="truncate" title={name}>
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
