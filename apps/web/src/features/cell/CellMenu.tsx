import * as ui from '@/components/ui/notebook'
import type { CellType } from '@trame/domain'
import {
  ArrowDown,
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

export function CellMenu({ view }: { view: CellViewState }) {
  const { cell, doc, index, actions } = view
  const { configure, convert, assist, duplicate, move, remove, replace, trace } = actions
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={'Options de ' + cell.name}
          className={ui.tool}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={configure}>
          <Settings2 />
          Configurer
        </DropdownMenuItem>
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
        {cell.type !== 'parameter' && cell.type !== 'data' && cell.type !== 'chart' && (
          <DropdownMenuItem onSelect={assist}>
            <MessageSquareText />
            Demander à l’assistant
          </DropdownMenuItem>
        )}
        {cell.type === 'data' && (
          <DropdownMenuItem onSelect={replace}>
            <FileInput />
            Remplacer les données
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
        <DropdownMenuItem className="text-destructive" onSelect={remove}>
          <Trash2 />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
