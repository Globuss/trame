import { Copy, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { NotebookText } from 'lucide-react'
import { navIcon } from '@/components/ui/notebook'
import type { Workspace } from './useWorkspace'

export function BookList({ workspace, rename }: { workspace: Workspace; rename: () => void }) {
  const { books, session, change, duplicateNotebook, askDelete } = workspace
  return (
    <nav aria-label="Carnets">
      <h2>
        Mes carnets <span>{books.length}</span>
      </h2>
      {books.map((s) => {
        const d = s.snapshot().doc
        return (
          <div
            className={
              'group/book my-0.5 flex min-h-9 min-w-0 items-center rounded-md pr-1 transition-colors hover:bg-sidebar-hover hover:text-background [&>button:first-child]:flex [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1 [&>button:first-child]:items-center [&>button:first-child]:gap-2.5 [&>button:first-child]:py-1.5 [&>button:first-child]:pl-2.5 [&>button:first-child>svg]:size-4 ' +
              (s === session
                ? 'bg-sidebar-active font-semibold text-background [&>button:first-child>svg]:text-sidebar-accent'
                : '')
            }
            key={d.id}
          >
            <button
              aria-current={s === session ? 'page' : undefined}
              onClick={() => change(s)}
              title={d.title.length > 22 ? d.title : undefined}
            >
              <NotebookText aria-hidden="true" className="text-sidebar-label" />
              <span className="truncate">{d.title || 'Sans titre'}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className={
                    navIcon +
                    ' opacity-0 transition-opacity group-has-[[aria-current=page]]/book:opacity-100 group-hover/book:opacity-100 group-focus-within/book:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100'
                  }
                  aria-label={'Options du carnet ' + d.title}
                >
                  <Ellipsis />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem
                  onSelect={() => {
                    change(s)
                    rename()
                  }}
                >
                  <Pencil />
                  Renommer
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => duplicateNotebook(s)}>
                  <Copy />
                  Dupliquer
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-destructive" onSelect={() => askDelete(s)}>
                  <Trash2 />
                  Supprimer
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      })}
    </nav>
  )
}
