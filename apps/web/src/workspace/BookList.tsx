import { memo, useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Copy, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { navIcon } from '@/components/ui/notebook'
import { defaultCover, covers } from '@/lib/covers'
import type { Session } from '@/lib/session'
import { cn } from '@/lib/utils'
import { BookCover, CoverChoices } from './BookCover'
import { InlineTitle } from './InlineTitle'
import { safe } from './errors'
import type { Workspace } from './useWorkspace'

type Actions = Pick<Workspace, 'change' | 'duplicateNotebook' | 'askDelete'>
type RowProps = { book: Session; current: boolean; act: (action: keyof Actions, book: Session) => void }

const BookRow = memo(function BookRow({ book, current, act }: RowProps) {
  const getTitle = () => book.snapshot().doc.title
  const getCover = () => book.snapshot().doc.cover
  const title = useSyncExternalStore(book.subscribe, getTitle, getTitle)
  const cover = useSyncExternalStore(book.subscribe, getCover, getCover) ?? defaultCover
  const requestRename = useRef(false)
  const [renaming, rename] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const name = title || 'Sans titre'
  const palette = (
    <CoverChoices
      selected={cover}
      change={(color) => safe(() => book.dispatch({ type: 'cover', cover: color }))}
    />
  )
  return (
    <div
      data-current={current ? '' : undefined}
      className={cn(
        'group/book relative flex min-h-9 [@media(max-height:775px)]:min-h-8 min-w-0 items-center rounded-lg px-1 transition-colors',
        current
          ? 'bg-sidebar-active font-semibold text-sidebar-accent'
          : 'font-medium hover:bg-sidebar-hover hover:text-heading',
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="grid size-8 shrink-0 place-items-center rounded-md hover:bg-background/90 data-[state=open]:bg-background"
            aria-label={'Couleur du carnet « ' + name + ' » (' + covers[cover].name + ')'}
            title="Changer la couleur du carnet"
          >
            <BookCover cover={cover} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">{palette}</DropdownMenuContent>
      </DropdownMenu>
      {renaming ? (
        <InlineTitle
          session={book}
          compact
          close={(restoreFocus) => {
            rename(false)
            if (restoreFocus) requestAnimationFrame(() => button.current?.focus({ preventScroll: true }))
          }}
        />
      ) : (
        <button
          ref={button}
          className="min-w-0 flex-1 truncate py-1.5 pl-1 text-left aria-[current=page]:pr-6 pointer-coarse:pr-6"
          aria-current={current ? 'page' : undefined}
          onClick={() => act('change', book)}
          title={name.length > 22 ? name : undefined}
        >
          {name}
        </button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            className={cn(
              navIcon,
              'absolute right-1 opacity-0 transition-opacity group-hover/book:opacity-100 group-focus-within/book:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100',
              current ? 'bg-sidebar-active opacity-100' : 'bg-sidebar-hover',
              renaming && 'hidden',
            )}
            aria-label={'Options du carnet ' + name}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          onCloseAutoFocus={(event) => {
            if (requestRename.current) {
              event.preventDefault()
              requestRename.current = false
              rename(true)
            }
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              requestRename.current = true
            }}
          >
            <Pencil /> Renommer
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => act('duplicateNotebook', book)}>
            <Copy /> Dupliquer
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {palette}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => act('askDelete', book)}>
            <Trash2 /> Supprimer
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
})

export function BookList({ workspace, books }: { workspace: Workspace; books: Session[] }) {
  // Les actions suivent la session courante, sans redessiner chaque menu à chaque frappe.
  const actions = useRef<Actions>(workspace)
  useLayoutEffect(() => {
    actions.current = workspace
  }, [workspace])
  const act = useCallback<RowProps['act']>((action, book) => actions.current[action](book), [])
  return books.map((book) => (
    <BookRow key={book.snapshot().doc.id} book={book} current={book === workspace.session} act={act} />
  ))
}
