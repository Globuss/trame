import { useState } from 'react'
import { Copy, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { navIcon } from '@/components/ui/notebook'
import type { Workspace } from './useWorkspace'

const covers = ['text-cover-iris', 'text-cover-orange', 'text-cover-green', 'text-cover-blue']

function BookCover({ index }: { index: number }) {
  // La couleur suit le carnet quand un autre est créé ou retiré de la liste.
  const [color] = useState(covers[index % covers.length])
  return (
    <svg
      aria-hidden="true"
      className={cn('size-[1.125rem] shrink-0', color)}
      viewBox="0 0 18 20"
      fill="none"
    >
      <rect x="1.5" y="1" width="15" height="18" rx="2.75" fill="currentColor" />
      <path d="M4.6 1v18" stroke="var(--color-heading)" strokeOpacity=".22" />
      <path d="M5.5 1v18" stroke="white" strokeOpacity=".32" />
      <path d="M8 5h5.5" stroke="white" strokeOpacity=".95" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M8 7.6h3.25" stroke="white" strokeOpacity=".6" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

export function BookList({ workspace, rename }: { workspace: Workspace; rename: () => void }) {
  const { books, session, change, duplicateNotebook, askDelete } = workspace
  return (
    <nav aria-label="Carnets">
      <h2>{books.every((book) => book.snapshot().example) ? 'Carnets d’exemple' : 'Carnets'}</h2>
      {books.map((s, index) => {
        const d = s.snapshot().doc
        return (
          <div
            className={cn(
              'group/book relative my-0.5 flex min-h-9 min-w-0 items-center rounded-lg pr-1 transition-colors',
              s === session
                ? 'bg-sidebar-active font-semibold text-sidebar-accent'
                : 'font-medium hover:bg-sidebar-hover hover:text-heading',
            )}
            key={d.id}
          >
            <button
              className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2.5 text-left aria-[current=page]:pr-6 pointer-coarse:pr-6"
              aria-current={s === session ? 'page' : undefined}
              onClick={() => change(s)}
              title={d.title.length > 22 ? d.title : undefined}
            >
              <BookCover index={books.length - index - 1} />
              <span className="truncate">{d.title || 'Sans titre'}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className={
                    navIcon +
                    ' absolute right-1 bg-sidebar-hover opacity-0 transition-opacity group-has-[[aria-current=page]]/book:bg-sidebar-active group-has-[[aria-current=page]]/book:opacity-100 group-hover/book:opacity-100 group-focus-within/book:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100'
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
