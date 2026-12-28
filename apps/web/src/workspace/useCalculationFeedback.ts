import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { CellFailure, type Diagnostic } from '@/lib/cellFailure'
import type { Output } from '@/lib/session'
import type { Navigation } from './useNavigation'
import { failed } from './errors'

// Le lien ne doit pas survivre à la correction, à une relance ou au changement de carnet.
export function useCalculationFeedback(results: Record<string, Output>, jump: Navigation['jump']) {
  const notice = useRef<{ id: string | number; cellId: string; diagnostic: Diagnostic } | undefined>(
    undefined,
  )
  useEffect(() => {
    const current = notice.current
    if (current && results[current.cellId]?.diagnostic !== current.diagnostic) {
      toast.dismiss(current.id)
      notice.current = undefined
    }
  }, [results])

  return (error: unknown) => {
    if (!(error instanceof CellFailure)) return failed(error)
    const { cellId, diagnostic } = error
    if (notice.current) toast.dismiss(notice.current.id)
    const id = toast.error(error.message, {
      description: diagnostic.hint,
      duration: 10000,
      action: {
        label: 'Voir l’erreur',
        onClick: (event) => {
          // Laisser Sonner restituer son focus avant de viser le diagnostic.
          event.currentTarget.blur()
          jump(cellId, 'error')
        },
      },
    })
    notice.current = { id, cellId, diagnostic }
  }
}
