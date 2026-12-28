import { useId, useMemo, useRef, useState } from 'react'
import { Disclosure } from '@/components/ui/disclosure'
import { Toolbar } from 'radix-ui'
import {
  AtSign,
  Bold,
  Eye,
  Heading1,
  Heading2,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
} from 'lucide-react'
import { Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { closeCompletion } from '@codemirror/autocomplete'
import type { Cell, Notebook } from '@trame/domain'
import { displayValue, type Outputs } from '@/lib/dynamic'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import {
  ConditionalDialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Note } from './OutputView'
import {
  activeFormats,
  editLink,
  formatNote,
  insertValue,
  readLink,
  type NoteFormat,
} from './noteFormatting'

const controls = [
  ['heading', 'Titre', Heading1],
  ['subheading', 'Sous-titre', Heading2],
  ['bold', 'Gras', Bold, 'B'],
  ['italic', 'Italique', Italic, 'I'],
  ['bullets', 'Liste à puces', List],
  ['numbered', 'Liste numérotée', ListOrdered],
  ['quote', 'Citation', Quote],
  ['link', 'Lien', Link2, 'K'],
] as const

const iconButton = 'size-7 text-muted-foreground aria-pressed:bg-accent aria-pressed:text-primary'
const field =
  'mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm font-normal text-foreground'

function LinkDialog({
  view,
  initial,
  close,
}: {
  view: EditorView
  initial: ReturnType<typeof readLink>
  close: () => void
}) {
  const [label, setLabel] = useState(initial.label)
  const [url, setUrl] = useState(initial.address)
  const [error, setError] = useState('')
  function update(address: string | null) {
    try {
      view.dispatch(editLink(initial, label, address))
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lien invalide.')
    }
  }
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          view.focus()
        }}
      >
        <DialogTitle>{initial.address ? 'Modifier le lien' : 'Insérer un lien'}</DialogTitle>
        <DialogDescription>Le lien s’ouvrira dans un nouvel onglet.</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            update(url)
          }}
        >
          <label className="text-sm font-medium">
            Texte du lien
            <input
              autoFocus={!initial.label}
              className={field}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <label className="text-sm font-medium">
            Adresse du lien
            <input
              autoFocus={!!initial.label}
              className={field}
              value={url}
              placeholder="https://"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setUrl(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            {initial.address && (
              <Button type="button" className="sm:mr-auto" variant="ghost" onClick={() => update(null)}>
                Retirer le lien
              </Button>
            )}
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Annuler
              </Button>
            </DialogClose>
            <Button type="submit">{initial.address ? 'Appliquer' : 'Insérer'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </ConditionalDialog>
  )
}

function Values({
  doc,
  outputs,
  choose,
}: {
  doc: Notebook
  outputs: Outputs
  choose: (name: string) => void
}) {
  const sources = doc.cells.filter((cell) => cell.type !== 'markdown')
  if (!sources.length)
    return (
      <DropdownMenuItem disabled>Ajoutez d’abord une cellule de données ou de calcul.</DropdownMenuItem>
    )
  return sources.map((cell) => (
    <DropdownMenuItem
      key={cell.id}
      textValue={cell.name}
      onSelect={() => choose(cell.name)}
      className="grid min-w-0 gap-0.5 text-left"
    >
      <span className="truncate font-mono text-xs">{cell.name}</span>
      <span className="truncate text-xs text-muted-foreground">
        {displayValue(doc, outputs, cell.name)}
      </span>
    </DropdownMenuItem>
  ))
}

function applyFormat(view: EditorView, format: NoteFormat) {
  closeCompletion(view)
  view.dispatch(formatNote(view.state, format))
  view.focus()
  return true
}

export function useNoteTools(cell: Cell, doc: Notebook, outputs: Outputs = {}) {
  const markdown = cell.type === 'markdown'
  const editor = useRef<EditorView | null>(null)
  const [active, setActive] = useState<NoteFormat[]>([])
  const [link, setLink] = useState<ReturnType<typeof readLink>>()
  const [preview, show] = useState(false)
  const previewId = useId()
  const extension = useMemo(
    () =>
      !markdown
        ? []
        : [
            Prec.highest(
              keymap.of([
                { key: 'Mod-b', run: (view) => applyFormat(view, 'bold') },
                { key: 'Mod-i', run: (view) => applyFormat(view, 'italic') },
                {
                  key: 'Mod-k',
                  run(view) {
                    closeCompletion(view)
                    setLink(readLink(view.state))
                    return true
                  },
                },
              ]),
            ),
            EditorView.updateListener.of((update) => {
              if (update.selectionSet || update.docChanged) setActive(activeFormats(update.state))
            }),
          ],
    [markdown],
  )
  function attach(view: EditorView) {
    if (!markdown) return
    editor.current = view
    setActive(activeFormats(view.state))
  }
  function apply(action: NoteFormat | 'link') {
    const view = editor.current
    if (!view) return
    if (action === 'link') setLink(readLink(view.state))
    else applyFormat(view, action)
  }

  return {
    extension,
    attach,
    toolbar: markdown && (
      <>
        <Toolbar.Root
          aria-label="Mise en forme de la note"
          loop
          className="flex flex-wrap items-center gap-0.5 border-b border-border bg-background px-2 py-1.5"
        >
          {controls.map(([action, label, Icon, key]) => (
            <Tooltip key={action}>
              <TooltipTrigger asChild>
                <Toolbar.Button asChild>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className={iconButton}
                    aria-label={label}
                    aria-pressed={action === 'link' ? undefined : active.includes(action)}
                    aria-haspopup={action === 'link' ? 'dialog' : undefined}
                    aria-keyshortcuts={key ? 'Control+' + key + ' Meta+' + key : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => apply(action)}
                  >
                    <Icon aria-hidden="true" />
                  </Button>
                </Toolbar.Button>
              </TooltipTrigger>
              <TooltipContent>
                {label}
                {key && <kbd className="ml-2">Ctrl/⌘ + {key}</kbd>}
              </TooltipContent>
            </Tooltip>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Toolbar.Button asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label="Insérer une valeur"
                  title="Insérer une valeur"
                  className="h-7 min-w-7 gap-1 text-primary has-[>svg]:px-1.5"
                >
                  <AtSign aria-hidden="true" />
                  <span className="hidden sm:inline">Valeur</span>
                </Button>
              </Toolbar.Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="max-h-72 w-60 max-w-[85vw] overflow-y-auto"
              onCloseAutoFocus={(event) => {
                event.preventDefault()
                editor.current?.focus()
              }}
            >
              <Values
                doc={doc}
                outputs={outputs}
                choose={(name) => {
                  const view = editor.current
                  if (view) view.dispatch(insertValue(view.state, name))
                }}
              />
            </DropdownMenuContent>
          </DropdownMenu>
          <Toolbar.Button asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-expanded={preview}
              aria-controls={previewId}
              aria-label="Aperçu de la note"
              title="Aperçu de la note"
              className="ml-auto h-7 min-w-7 gap-1 text-muted-foreground aria-expanded:bg-accent aria-expanded:text-primary has-[>svg]:px-1.5"
              onClick={() => show(!preview)}
            >
              <Eye aria-hidden="true" />
              <span className="hidden sm:inline">Aperçu</span>
            </Button>
          </Toolbar.Button>
        </Toolbar.Root>
        {link && editor.current && (
          <LinkDialog initial={link} view={editor.current} close={() => setLink(undefined)} />
        )}
      </>
    ),
    preview: markdown && (
      <Disclosure id={previewId} open={preview}>
        <section
          aria-label="Aperçu de la note"
          className="max-h-80 overflow-auto border-t bg-background px-4 py-3 text-foreground wrap-anywhere"
        >
          <Note source={cell.source} doc={doc} results={outputs} />
        </section>
      </Disclosure>
    ),
  }
}
