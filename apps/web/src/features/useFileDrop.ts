import { useEffect, useState, type DragEvent } from 'react'

export type DropState = 'idle' | 'ready' | 'multiple'
type Options = {
  disabled: boolean
  onFile: (file: File) => void
  onError: (message: string) => void
}

// Hors cible, le navigateur ouvrirait le fichier à la place du carnet.
// Les zones actives interceptent déjà ces événements pendant la capture.
export function preventFileNavigation(event: DragEvent) {
  if (!event.dataTransfer.types.includes('Files') || event.defaultPrevented) return
  event.preventDefault()
  event.dataTransfer.dropEffect = 'none'
}

// Avant le dépôt, le navigateur peut masquer les fichiers ou ajouter du texte.
function preview(items: DataTransferItemList) {
  if (!items || items.length < 2) return 'ready'
  let count = 0
  for (const item of items) {
    if (item.kind === 'file' && ++count > 1) return 'multiple'
  }
  return 'ready'
}

export function createFileDrop(notify: (state: DropState) => void) {
  let state: DropState = 'idle'
  let target: EventTarget | null = null
  function change(next: DropState) {
    if (state === next) return
    state = next
    notify(next)
  }
  function reset() {
    target = null
    change('idle')
  }

  function handlers({ disabled, onFile, onError }: Options) {
    function hover(event: DragEvent) {
      const transfer = event.dataTransfer
      if (!transfer.types.includes('Files')) return
      event.preventDefault()
      event.stopPropagation()
      transfer.dropEffect = disabled ? 'none' : 'copy'
      if (disabled) return reset()
      target = event.target
      change(preview(transfer.items))
    }

    return {
      onDragEnterCapture: hover,
      onDragOverCapture: hover,
      onDragLeaveCapture(event: DragEvent) {
        // L'entrée sur le prochain enfant précède la sortie du précédent,
        // même si le navigateur ne fournit pas relatedTarget.
        if (target !== event.target) return
        const next = event.relatedTarget
        if (next && next instanceof Node && event.currentTarget.contains(next)) return
        reset()
      },
      onDropCapture(event: DragEvent) {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.stopPropagation()
        reset()
        if (disabled) return
        const files = event.dataTransfer.files
        if (files.length === 1) onFile(files[0])
        else onError('Déposez un seul fichier à la fois.')
      },
    }
  }
  return { handlers, reset }
}

export function useFileDrop(options: Options) {
  const [state, setState] = useState<DropState>('idle')
  const [drop] = useState(() => createFileDrop(setState))
  useEffect(() => {
    if (state === 'idle') return
    if (options.disabled) return drop.reset()
    window.addEventListener('blur', drop.reset)
    window.addEventListener('dragend', drop.reset)
    return () => {
      window.removeEventListener('blur', drop.reset)
      window.removeEventListener('dragend', drop.reset)
    }
  }, [state, options.disabled, drop])
  const visible: DropState = options.disabled ? 'idle' : state
  return { state: visible, handlers: drop.handlers(options) }
}
