import * as ui from '@/components/ui/notebook'
import { useRef } from 'react'
import { linkedFormat, type CellType } from '@trame/domain'
import {
  ArrowDown,
  Play,
  RefreshCw,
  PauseCircle,
  PlayCircle,
  Braces,
  History,
  ChevronUp,
  ArrowRightLeft,
  ArrowUp,
  Copy,
  Ellipsis,
  GitFork,
  MessageSquareText,
  Settings2,
  Trash2,
  FileInput,
} from 'lucide-react'
import { types } from '@/lib/templates'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Glyph } from '../Common'
import type { CellViewState } from './useCellView'

export function CellMenu({ view, compact = false }: { view: CellViewState; compact?: boolean }) {
  const { cell, doc, index, actions } = view
  const { convert, assist, duplicate, move, remove, replace, trace } = actions
  const trigger = useRef<HTMLButtonElement>(null)
  const toggleSettings = useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          size="icon-sm"
          variant="ghost"
          aria-label={'Options de ' + cell.name}
          className={ui.tool}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-60"
        onCloseAutoFocus={(event) => {
          // Attendre que le menu libère le clavier avant de cibler le formulaire.
          if (!toggleSettings.current) return
          toggleSettings.current = false
          event.preventDefault()
          view.settings.toggle(trigger.current)
        }}
      >
        <DropdownMenuItem
          {...view.settings.state}
          onSelect={() => {
            toggleSettings.current = true
          }}
        >
          <Settings2 />
          {view.settings.open ? 'Fermer les réglages' : 'Configurer'}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={actions.toggleDisabled} disabled={view.running}>
          {cell.disabled ? <PlayCircle /> : <PauseCircle />}
          {cell.disabled ? 'Réactiver la cellule' : 'Désactiver la cellule'}
        </DropdownMenuItem>
        {compact && (
          <>
            <DropdownMenuItem onSelect={actions.run} disabled={view.running || !!view.blocker}>
              <Play />{' '}
              <span className="truncate">
                {cell.type === 'chart' ? 'Actualiser le graphique' : 'Actualiser le tableau'}
              </span>
            </DropdownMenuItem>
            {view.out?.revision && (
              <DropdownMenuItem onSelect={() => actions.explore(cell.id)}>
                <History /> Voir les résultats (n° {view.out.revision})
              </DropdownMenuItem>
            )}
            {cell.type === 'data' && !linkedFormat(cell) && (
              <DropdownMenuItem onSelect={actions.toggleDataEditor}>
                <Braces /> Modifier les données JSON
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={actions.toggleCollapse}>
              <ChevronUp /> Replier
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ArrowRightLeft />
            Convertir en…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {(Object.keys(types) as CellType[])
              .filter((t) => t !== cell.type)
              .map((t) => (
                <DropdownMenuItem key={t} onSelect={() => convert(t, cell.source)}>
                  <Glyph type={t} />
                  {types[t]}
                </DropdownMenuItem>
              ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {cell.type !== 'markdown' && (
          <DropdownMenuItem onSelect={trace}>
            <GitFork />
            Voir les dépendances
          </DropdownMenuItem>
        )}
        {!['parameter', 'data', 'chart', 'quality'].includes(cell.type) && (
          <DropdownMenuItem onSelect={assist}>
            <MessageSquareText />
            Demander à l’assistant
          </DropdownMenuItem>
        )}
        {cell.type === 'data' && !cell.lakeId && (
          <DropdownMenuItem onSelect={replace} disabled={!!cell.disabled}>
            <FileInput />
            Remplacer les données
          </DropdownMenuItem>
        )}
        {cell.type === 'data' && !!view.consumers.length && (
          <DropdownMenuItem
            disabled={!!view.blocker || view.running || !view.hasData}
            onSelect={actions.refreshLinked}
          >
            <RefreshCw />
            Relancer les calculs liés
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={duplicate}>
          <Copy />
          Dupliquer
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === 0} onSelect={() => move(-1)}>
          <ArrowUp />
          Monter
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === doc.cells.length - 1} onSelect={() => move(1)}>
          <ArrowDown />
          Descendre
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={remove}>
          <Trash2 />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
