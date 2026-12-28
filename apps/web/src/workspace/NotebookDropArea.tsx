import type { ReactNode, Ref } from 'react'
import { LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { DropFolder } from '@/features/DropFolder'
import { DropPrompt } from '@/features/FileDropZone'
import { useFileDrop, type DropState } from '@/features/useFileDrop'

type Props = {
  notebook: Ref<HTMLDivElement>
  disabled: boolean
  busy: boolean
  onFile: (file: File) => void
  children: ReactNode
}

// L’indication reste dans la partie visible de la feuille, même en fin de carnet.
// Les enfants restent stables pendant les changements d’état du glisser-déposer.
export function NotebookDropArea({ notebook, disabled, busy, onFile, children }: Props) {
  const { state, handlers } = useFileDrop({
    disabled: disabled || busy,
    onFile,
    onError: (message) => toast.error(message),
  })
  return (
    <div
      data-dragging={state !== 'idle' ? '' : undefined}
      className="@container relative isolate flex min-h-0 min-w-0 flex-1 data-dragging:select-none"
      {...handlers}
    >
      <div
        ref={notebook}
        className="relative isolate min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scroll-pt-4 bg-canvas"
      >
        {children}
      </div>
      <DropOverlay state={state} busy={busy && !disabled} />
    </div>
  )
}

export function DropOverlay({ state, busy }: { state: DropState; busy: boolean }) {
  const multiple = state === 'multiple'
  return (
    <div role="status" className="pointer-events-none absolute inset-0 z-10 select-none">
      <div
        data-active={state !== 'idle' ? '' : undefined}
        data-multiple={multiple ? '' : undefined}
        aria-hidden={state === 'idle'}
        className="group/drop absolute inset-2 grid place-items-center rounded-xl border-2 border-primary/75 bg-canvas/75 p-3 text-primary opacity-0 motion-safe:transition-opacity duration-150 ease-paper data-active:opacity-100 data-multiple:border-negative/70 data-multiple:text-negative"
      >
        <div className="flex max-w-full translate-y-1 flex-col items-center gap-2 rounded-xl border bg-background px-8 pt-5 pb-6 text-center shadow-flyout motion-safe:transition-transform duration-150 ease-paper group-data-active/drop:translate-y-0 @max-[400px]:px-4">
          <DropFolder className="w-28 max-h-[20dvh]" />
          <div className="text-xl">
            <DropPrompt state={state} />
          </div>
        </div>
      </div>
      {busy && (
        <div className="mx-auto mt-4 flex w-fit items-center gap-2 rounded-lg border bg-background px-4 py-2 text-ui font-medium shadow-flyout motion-safe:animate-in motion-safe:fade-in motion-safe:delay-150 motion-safe:fill-mode-both motion-safe:duration-150">
          <LoaderCircle aria-hidden="true" className="size-4 text-primary motion-safe:animate-spin" />
          Lecture du fichier…
        </div>
      )}
    </div>
  )
}
