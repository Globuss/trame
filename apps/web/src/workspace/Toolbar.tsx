import { ariaShortcut, shortcutText } from '@/lib/shortcuts'
import {
  Database,
  MessageSquareText,
  PanelLeft,
  Play,
  Printer,
  Redo2,
  RefreshCw,
  Share2,
  Square,
  Undo2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/features/Common'
import { ViewSwitcher } from '@/features/Workspace'
import { DraftStatus } from '@/features/Versions'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'
import { ToolsMenu } from './ToolsMenu'

type Props = { navigation: Navigation; workspace: Workspace }

export function Toolbar({ navigation, workspace }: Props) {
  const { mode, appMode, switchView, side, toggleSide, panel, togglePanel, setOverlay } = navigation
  const { drafts, state, session, run } = workspace
  const { doc, running } = state
  const documentStatus = state.localVersion
    ? 'Version locale'
    : state.example
      ? 'Données fictives'
      : state.dirty
        ? 'Non exporté'
        : 'Fichier local'
  return (
    <header className="@container/tools flex h-16 shrink-0 items-center gap-3 border-b bg-background px-6 max-[1260px]:px-3 max-[1260px]:gap-1.5 max-[861px]:h-14 max-[861px]:gap-2 max-[690px]:gap-1 max-[690px]:px-1.5">
      {!side && (
        <IconButton label="Afficher la navigation" onClick={() => toggleSide(true)}>
          <PanelLeft />
        </IconButton>
      )}
      <ViewSwitcher mode={mode} change={switchView} />
      {!appMode && (
        <div
          role="group"
          aria-label="Historique des modifications"
          className="flex items-center border-l pl-3 max-[690px]:border-0 max-[690px]:pl-0"
        >
          <IconButton
            label="Annuler la dernière modification"
            shortcut="undo"
            disabled={!session.canUndo}
            onClick={() => session.undo()}
          >
            <Undo2 />
          </IconButton>
          <IconButton
            label="Rétablir"
            shortcut="redo"
            disabled={!session.canRedo}
            onClick={() => session.undo(true)}
          >
            <Redo2 />
          </IconButton>
        </div>
      )}
      <div className="shrink-0 pl-1 @max-[1120px]/tools:hidden">
        <DraftStatus
          drafts={drafts}
          doc={doc}
          fallback={documentStatus}
          onClick={() => togglePanel('versions')}
        />
      </div>
      <div className="ml-auto flex items-center gap-1 max-[861px]:gap-0">
        {!appMode && (
          <Button
            size="sm"
            variant="ghost"
            aria-label="Explorer les variables et fonctions"
            aria-pressed={panel?.type === 'explore'}
            title="Variables, tableaux et fonctions"
            className="text-cell text-subtle aria-pressed:bg-active aria-pressed:text-primary max-[550px]:w-8 max-[550px]:px-0! max-[350px]:hidden"
            onClick={() => togglePanel('explore')}
          >
            <Database />
            <span className="max-[550px]:hidden">Variables</span>
          </Button>
        )}
        {appMode ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={!!running}
            aria-label="Rapport PDF"
            title="Rapport PDF"
            className="max-[560px]:w-8 max-[560px]:px-0!"
            onClick={() => setOverlay('report')}
          >
            <Printer />
            <span className="max-[560px]:hidden">PDF</span>
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              aria-pressed={panel?.type === 'ai'}
              className="h-8.5 text-cell text-subtle aria-pressed:bg-active aria-pressed:text-primary max-[1280px]:w-8 max-[1280px]:px-0! max-[1280px]:[&_span]:hidden max-[420px]:hidden"
              onClick={() => togglePanel('ai')}
              aria-label="Assistant"
            >
              <MessageSquareText />
              <span>Assistant</span>
            </Button>
            <ToolsMenu workspace={workspace} togglePanel={togglePanel} />
            <div className="mx-2 h-5 w-px bg-border max-[690px]:hidden" />
          </>
        )}
        <Button
          size="sm"
          variant="outline"
          aria-label="Partager et exporter le carnet"
          aria-keyshortcuts={ariaShortcut('share')}
          title={'Partager et exporter le carnet (' + shortcutText('share') + ')'}
          className="h-9 rounded-lg text-cell font-semibold text-foreground @max-[674px]/tools:w-8 @max-[674px]/tools:px-0!"
          onClick={() => setOverlay('export')}
        >
          <Share2 />
          <span className="@max-[674px]/tools:hidden">Partager</span>
        </Button>
        <Button
          size="sm"
          className="ml-1.5 h-9 min-w-32 gap-2 rounded-lg text-cell font-semibold has-[>svg]:px-3.5 max-[690px]:ml-1 max-[690px]:min-w-0 max-[690px]:gap-1 max-[690px]:text-xs max-[420px]:px-2! max-[390px]:[&_svg]:hidden [&_svg]:size-3.5!"
          disabled={!running && !doc.cells.some((c) => c.type !== 'markdown')}
          aria-keyshortcuts={running ? undefined : ariaShortcut('run')}
          title={
            running
              ? undefined
              : (appMode && !state.interactive ? 'Actualiser' : 'Tout exécuter') +
                ' (' +
                shortcutText('run') +
                ')'
          }
          onClick={() => (running ? session.stop() : run(undefined, appMode))}
        >
          {running ? (
            <>
              <Square fill="currentColor" />
              Arrêter
            </>
          ) : appMode && !state.interactive ? (
            <>
              <RefreshCw />
              Actualiser
            </>
          ) : (
            <>
              <Play fill="currentColor" />
              <span className="max-[390px]:sr-only">Tout exécuter</span>
              <span className="min-[390px]:hidden" aria-hidden="true">
                Lancer
              </span>
            </>
          )}
        </Button>
      </div>
    </header>
  )
}
