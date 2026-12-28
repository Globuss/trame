import { useCallback, useLayoutEffect, useRef } from 'react'
import { toast } from 'sonner'
import type { Workspace } from './useWorkspace'

// Un clic différé ne doit jamais exécuter un autre document ou une autre version.
export function useSourceRefresh({ session, state, run }: Pick<Workspace, 'session' | 'state' | 'run'>) {
  const notice = useRef<{ key: string | number; isValid: () => boolean } | undefined>(undefined)
  const clearNotice = useCallback(() => {
    if (notice.current) toast.dismiss(notice.current.key)
    notice.current = undefined
  }, [])
  useLayoutEffect(() => clearNotice, [session, clearNotice])
  useLayoutEffect(() => {
    if (notice.current && !notice.current.isValid()) clearNotice()
  }, [state.doc, state.results, state.environment, state.interactive, state.running, clearNotice])

  return (id: string, message: string) => {
    clearNotice()
    const { doc, results, environment, interactive } = session.snapshot()
    const count = session.refreshPlan(id).length
    if (!count) return toast.success(message)
    const isValid = () => {
      const now = session.snapshot()
      return (
        now.doc === doc &&
        now.results === results &&
        now.environment === environment &&
        now.interactive === interactive &&
        !now.running
      )
    }
    const key = toast.success(message, {
      duration: 12000,
      description: count === 1 ? 'Un calcul à mettre à jour.' : count + ' calculs à mettre à jour.',
      action: {
        label: 'Relancer',
        onClick: () => {
          if (notice.current?.key !== key || !isValid()) return
          run(id, true)
        },
      },
    })
    notice.current = { key, isValid }
  }
}
