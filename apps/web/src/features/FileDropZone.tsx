import { useId } from 'react'
import { FolderOpen, LoaderCircle } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { DropFolder } from './DropFolder'
import type { DropState } from './useFileDrop'

const importKinds = 'Tableaux, notes, images et carnets'

export function DropPrompt({ state, formats = importKinds }: { state: DropState; formats?: string }) {
  const multiple = state === 'multiple'
  return (
    <span className="flex flex-col gap-1">
      <span className="font-semibold tracking-tight text-balance text-heading">
        {multiple ? 'Plusieurs fichiers détectés' : 'Relâchez pour importer'}
      </span>
      <span className="text-cell leading-normal text-pretty text-subtle group-data-multiple/drop:text-negative">
        {multiple ? 'Déposez un seul fichier à la fois.' : formats}
      </span>
    </span>
  )
}

type Props = {
  state: DropState
  busy: boolean
  choose: () => void
  formats?: string
}

export function FileDropZone({ state, busy, choose, formats = importKinds }: Props) {
  const hint = useId()
  const active = state !== 'idle'
  return (
    <div className="@container">
      <button
        type="button"
        onClick={choose}
        disabled={busy}
        aria-label="Choisir un fichier"
        aria-describedby={hint}
        aria-busy={busy}
        data-ready={state === 'ready' ? '' : undefined}
        data-multiple={state === 'multiple' ? '' : undefined}
        className="group/drop relative isolate flex w-full items-center justify-between gap-2 overflow-hidden rounded-xl border border-primary/20 bg-editor px-6 py-5 text-left text-primary select-none hover:border-primary/45 focus-visible:border-ring data-ready:border-primary data-multiple:border-negative data-multiple:text-negative @max-[400px]:px-4 @max-[300px]:py-4"
      >
        <span
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-active opacity-30 motion-safe:transition-opacity duration-200 ease-paper group-hover/drop:opacity-70 group-data-ready/drop:opacity-100 group-data-multiple/drop:bg-loss-bg group-data-multiple/drop:opacity-100"
        />
        <span className="grid min-w-0 flex-1 items-center text-lg leading-snug">
          <span
            aria-hidden={active}
            className="col-start-1 row-start-1 flex min-w-0 flex-col items-start motion-safe:transition-opacity duration-150 ease-paper aria-hidden:opacity-0"
          >
            <span className="font-semibold tracking-tight text-balance text-heading">
              <span className="pointer-coarse:hidden">Déposez un fichier ici</span>
              <span className="hidden pointer-coarse:inline">Depuis cet appareil</span>
            </span>
            <span id={hint} className="mt-1 text-cell leading-normal text-pretty text-subtle">
              {formats}
            </span>
            <span
              className={buttonVariants({
                size: 'sm',
                className: 'mt-4 min-h-9 pointer-coarse:min-h-10 group-hover/drop:bg-primary/90',
              })}
            >
              {busy ? (
                <LoaderCircle aria-hidden="true" className="motion-safe:animate-spin" />
              ) : (
                <FolderOpen aria-hidden="true" />
              )}
              {busy ? 'Lecture du fichier…' : 'Choisir un fichier'}
            </span>
          </span>
          <span
            aria-hidden={!active}
            className="col-start-1 row-start-1 min-w-0 motion-safe:transition-opacity duration-150 ease-paper aria-hidden:opacity-0"
          >
            <DropPrompt state={state} formats={formats} />
          </span>
        </span>
        <DropFolder className="w-32 shrink-0 @max-[400px]:w-23 @max-[300px]:hidden" />
      </button>
      <span className="sr-only" role="status">
        {busy ? 'Lecture du fichier…' : active && <DropPrompt state={state} formats={formats} />}
      </span>
    </div>
  )
}
