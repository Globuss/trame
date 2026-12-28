import { ArrowUpRight, PauseCircle, GitFork } from 'lucide-react'
import type { CellViewState } from './useCellView'

export function ExecutionNotice({ view }: { view: CellViewState }) {
  const { blocker, cell, actions, running } = view
  if (!blocker) return null
  const pause = !!cell.disabled
  const Icon = pause ? PauseCircle : GitFork
  return (
    <div className="flex items-center gap-2 bg-paper py-1.5 px-3 text-xs leading-normal text-subtle motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150 group-[[data-note]]/note:mb-1 group-[[data-note]]/note:rounded-lg">
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 wrap-anywhere" role="status">
        {pause ? (
          'Cellule désactivée'
        ) : (
          <>
            Calcul suspendu car <code className="font-medium text-heading">{blocker.name}</code> est
            désactivée.
          </>
        )}
      </span>
      <button
        type="button"
        className="flex min-h-7 shrink-0 items-center gap-1 rounded-md px-2 font-medium text-primary transition-colors hover:bg-active focus-visible:bg-active disabled:opacity-60"
        disabled={pause && running}
        onClick={pause ? actions.toggleDisabled : () => actions.jump(blocker.id)}
        aria-label={pause ? 'Réactiver ' + cell.name : 'Voir la cellule ' + blocker.name}
      >
        {pause ? 'Réactiver' : 'Voir la source'}
        {!pause && <ArrowUpRight aria-hidden="true" className="size-3.5" />}
      </button>
    </div>
  )
}
