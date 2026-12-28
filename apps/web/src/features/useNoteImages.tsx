import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { EditorView } from '@codemirror/view'
import { closeCompletion } from '@codemirror/autocomplete'
import { ExternalChange } from '@uiw/react-codemirror'
import { ImagePlus } from 'lucide-react'
import { Toolbar } from 'radix-ui'
import { toast } from 'sonner'
import { imageReferences, type Cell } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { noteImageAccept, readNoteImage } from '@/lib/noteImages'

type Images = NonNullable<Cell['images']>
export type AttachImage = (source: string, images: Images) => void

// CodeMirror annule les changements de texte dans l'éditeur actif. Conserver
// temporairement les images retirées permet d'annuler aussi une suppression.
export class ImageHistory {
  private readonly items = new Map<string, string>()
  private bytes = 0

  remember(images?: Images) {
    for (const [key, url] of Object.entries(images ?? {})) {
      if (this.items.has(key)) continue
      this.items.set(key, url)
      this.bytes += url.length
      while (this.bytes > 8 * 1024 * 1024 || this.items.size > 32) {
        const [old, value] = this.items.entries().next().value!
        this.items.delete(old)
        this.bytes -= value.length
      }
    }
  }

  restore(source: string, current?: Images) {
    if (!this.items.size || !source.includes('attachment:')) return
    let restored: Images | undefined
    for (const key of imageReferences(source)) {
      const old = this.items.get(key)
      if (old && !current?.[key]) {
        restored ??= {}
        restored[key] = old
      }
    }
    return restored
  }
}

export function useNoteImages(editor: RefObject<EditorView | null>, cell: Cell, attach?: AttachImage) {
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const latest = useRef(attach)
  latest.current = attach
  const history = useMemo(() => new ImageHistory(), [cell.id])
  useLayoutEffect(() => history.remember(cell.images), [history, cell.images])

  const insert = useCallback(
    async (file: File) => {
      const view = editor.current
      if (!view || !latest.current) return
      const before = view.state.doc
      const { from, to } = view.state.selection.main
      setBusy(true)
      try {
        const image = await readNoteImage(file)
        if (view !== editor.current || !view.dom.isConnected || !latest.current) return
        if (view.state.doc !== before) throw new Error('La note a changé. Insérez l’image à nouveau.')
        const prefix = from && before.sliceString(from - 1, from) !== '\n' ? '\n\n' : ''
        const insert = prefix + image.source + '\n'
        const start = from + prefix.length + 2
        const source = before.sliceString(0, from) + insert + before.sliceString(to)
        latest.current(source, image.images)
        closeCompletion(view)
        view.dispatch({
          changes: { from, to, insert },
          selection: { anchor: start, head: start + 'Image'.length },
          annotations: ExternalChange.of(true),
          scrollIntoView: true,
        })
        view.focus()
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Impossible d’insérer cette image.')
      } finally {
        setBusy(false)
      }
    },
    [editor],
  )

  const paste = useMemo(
    () =>
      EditorView.domEventHandlers({
        paste(event) {
          const file = event.clipboardData?.files[0]
          if (!file?.type.startsWith('image/') || !latest.current) return false
          event.preventDefault()
          void insert(file)
          return true
        },
      }),
    [insert],
  )
  return {
    history,
    paste,
    button: attach && (
      <>
        <input
          ref={fileInput}
          type="file"
          accept={noteImageAccept}
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void insert(file)
          }}
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Toolbar.Button asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="Insérer une image"
                className="size-7 text-muted-foreground"
                disabled={busy}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => fileInput.current?.click()}
              >
                <ImagePlus aria-hidden="true" />
              </Button>
            </Toolbar.Button>
          </TooltipTrigger>
          <TooltipContent>Insérer une image locale (PNG, JPEG ou WebP, 2 Mio maximum)</TooltipContent>
        </Tooltip>
      </>
    ),
  }
}
