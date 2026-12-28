import { shortcutText } from '@/lib/shortcuts'
import {
  Columns2,
  Database,
  Ellipsis,
  History,
  Network,
  Redo2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Undo2,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { workspace: Workspace; togglePanel: Navigation['togglePanel'] }

export function ToolsMenu({ workspace: { state, session, run }, togglePanel }: Props) {
  const { doc, running } = state
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label="Outils du carnet" title="Outils du carnet">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-68">
        <DropdownMenuItem onSelect={() => togglePanel('find')}>
          <Search />
          Rechercher et remplacer
          <kbd className="ml-auto whitespace-nowrap font-sans">{shortcutText('find')}</kbd>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => togglePanel('versions')}>
          <History />
          Versions locales
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => togglePanel('explore')}>
          <Database /> Variables et fonctions
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => togglePanel('compare')}>
          <Columns2 />
          Comparer les résultats
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => togglePanel('graph')}>
          <Network />
          Dépendances
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => togglePanel('engine')}>
          <SlidersHorizontal />
          Mode de calcul
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={!!running || !doc.cells.some((c) => c.type !== 'markdown')}
          onSelect={() => run(undefined, true)}
        >
          <RefreshCw />
          {state.interactive ? 'Relancer tous les calculs' : 'Actualiser les résultats'}
          <kbd className="ml-auto whitespace-nowrap font-sans">{shortcutText('refresh')}</kbd>
        </DropdownMenuItem>
        <div className="hidden max-[1380px]:block">
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!session.canUndo} onSelect={() => session.undo()}>
            <Undo2 />
            Annuler
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!session.canRedo} onSelect={() => session.undo(true)}>
            <Redo2 />
            Rétablir
          </DropdownMenuItem>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
