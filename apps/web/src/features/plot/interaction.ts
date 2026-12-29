import type { PlotModel } from './model'

type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

// Une touche non reconnue reste disponible pour le carnet ou le navigateur.
export function plotKey(event: KeyPress, active: number | undefined, count: number) {
  if (!count || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  switch (event.key) {
    case 'Home':
      return 0
    case 'End':
      return count - 1
    case 'ArrowLeft':
      return Math.max(0, (active ?? count) - 1)
    case 'ArrowRight':
      return Math.min(count - 1, (active ?? -1) + 1)
    case 'Escape':
      return active === undefined ? undefined : 'close'
  }
}

export function pointAt({ left, right, X, span, n }: PlotModel, offset: number) {
  if (!n || !Number.isFinite(offset) || offset < left - 6 || offset > right + 6) return
  return Math.max(0, Math.min(n - 1, Math.round((offset - X(0)) / span)))
}
