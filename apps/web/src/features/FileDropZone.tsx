import { useState } from 'react'
import { ClipboardPaste } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FileButton } from '@/components/ui/file-button'

type Props = {
  busy: boolean
  choose: () => void
  drop: (file: File) => void
  paste?: () => void
  formats: string
  setError: (message: string) => void
}

export function FileDropZone({ busy, choose, drop, paste, formats, setError }: Props) {
  const [dragging, setDragging] = useState(false)
  return (
    <div
      role="group"
      aria-label="Importer un fichier"
      data-dragging={dragging ? '' : undefined}
      className="@container flex flex-col items-center gap-3 rounded-lg border border-dashed border-input bg-muted px-3 py-5 text-center transition-colors duration-150 ease-paper data-dragging:border-ring data-dragging:bg-active"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy'
        if (!busy) setDragging(true)
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
          return
        setDragging(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        if (busy) return
        const files = event.dataTransfer.files
        if (files.length === 1) drop(files[0])
        else setError('Déposez un seul fichier à la fois.')
      }}
    >
      <div role="status" className="space-y-1">
        <p className="text-ui font-medium text-heading">
          {busy ? (
            'Lecture du fichier…'
          ) : dragging ? (
            'Relâchez le fichier ici'
          ) : (
            <span className="pointer-coarse:hidden">Déposez un fichier ici</span>
          )}
        </p>
        <p className="text-xs text-subtle">{formats}</p>
      </div>
      <div className="flex w-full flex-col justify-center gap-2 @min-[352px]:flex-row">
        <FileButton variant="default" busy={busy} onClick={choose}>
          Choisir un fichier
        </FileButton>
        {paste && (
          <Button
            type="button"
            className="pointer-coarse:min-h-10"
            variant="outline"
            disabled={busy}
            onClick={paste}
          >
            <ClipboardPaste aria-hidden="true" />
            Coller un tableau
          </Button>
        )}
      </div>
    </div>
  )
}
