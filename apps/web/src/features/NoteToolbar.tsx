import { ariaShortcut, bindings, shortcutText } from '@/lib/shortcuts'
import { useId, useMemo, useRef, useState } from 'react'
import { Disclosure } from '@/components/ui/disclosure'
import { Toolbar } from 'radix-ui'
import { Bold, Eye, Heading1, Heading2, Italic, Link2, List, ListOrdered, Quote } from 'lucide-react'
import { Prec } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { closeCompletion } from '@codemirror/autocomplete'
import type { Cell, Notebook } from '@trame/domain'
import type { Outputs } from '@/lib/dynamic'
import { Button } from '@/components/ui/button'
import { NoteValues } from './NoteValues'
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
import { useNoteImages, type AttachImage } from './useNoteImages'
import { activeFormats, editLink, formatNote, readLink, type NoteFormat } from './noteFormatting'

const controls = [
  ['heading', 'Titre', Heading1],
  ['subheading', 'Sous-titre', Heading2],
  ['bold', 'Gras', Bold, 'bold'],
  ['italic', 'Italique', Italic, 'italic'],
  ['bullets', 'Liste à puces', List],
  ['numbered', 'Liste numérotée', ListOrdered],
  ['quote', 'Citation', Quote],
  ['link', 'Lien', Link2, 'link'],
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

function applyFormat(view: EditorView, format: NoteFormat) {
  closeCompletion(view)
  view.dispatch(formatNote(view.state, format))
  view.focus()
  return true
}

export function useNoteTools(
  cell: Cell,
  doc: Notebook,
  outputs: Outputs = {},
  attachImage?: AttachImage,
) {
  const markdown = cell.type === 'markdown'
  const editor = useRef<EditorView | null>(null)
  const { paste, button, history } = useNoteImages(editor, cell, attachImage)
  const [active, setActive] = useState<NoteFormat[]>([])
  const [link, setLink] = useState<ReturnType<typeof readLink>>()
  const [preview, show] = useState(false)
  const previewId = useId()
  const extension = useMemo(
    () =>
      !markdown
        ? []
        : [
            paste,
            Prec.highest(
              keymap.of([
                { key: bindings.bold, run: (view) => applyFormat(view, 'bold') },
                { key: bindings.italic, run: (view) => applyFormat(view, 'italic') },
                {
                  key: bindings.link,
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
    [markdown, paste],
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
    history,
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
                    aria-keyshortcuts={key ? ariaShortcut(key) : undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => apply(action)}
                  >
                    <Icon aria-hidden="true" />
                  </Button>
                </Toolbar.Button>
              </TooltipTrigger>
              <TooltipContent>
                {label}
                {key && <kbd className="ml-2">{shortcutText(key)}</kbd>}
              </TooltipContent>
            </Tooltip>
          ))}
          {button}
          <NoteValues doc={doc} outputs={outputs} editor={editor} />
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
          <Note source={cell.source} images={cell.images} doc={doc} results={outputs} />
        </section>
      </Disclosure>
    ),
  }
}
