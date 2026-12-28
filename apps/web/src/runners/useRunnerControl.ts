import { useQuery } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import type { Session } from '@/lib/session'
import { IsolatedExecution, type RunnerProfile } from './application/execution'
import { compatibleProfile, missingKernel } from './application/capabilities'
import { HttpRunners } from './infrastructure/http'

const gateway = new HttpRunners()

export function useRunnerControl(session: Session, inline = false) {
  const { environment, running, doc } = useSyncExternalStore(session.subscribe, session.snapshot)
  const [open, setOpen] = useState(false)
  const [selection, choose] = useState<string>()
  // Seul le catalogue public passe par le cache. L'exécution suit le cycle du carnet.
  const catalog = useQuery({
    queryKey: ['runners', 'catalog'],
    enabled: open,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const timeout = AbortSignal.timeout(12000)
      try {
        return await gateway.catalog(AbortSignal.any([signal, timeout]))
      } catch (error) {
        if (timeout.aborted) throw new Error('La vérification du serveur a dépassé 12 secondes.')
        throw error
      }
    },
  })
  const recommended =
    inline && open && catalog.data?.available
      ? compatibleProfile(doc.cells, catalog.data.profiles)
      : undefined
  const preferred =
    inline && open && doc.cells.every((c) => !missingKernel(c)) ? 'browser' : recommended?.version
  const chosen = selection ?? preferred ?? environment?.version ?? 'browser'
  const selected = catalog.data?.profiles.find((p) => p.version === chosen)
  const unavailable =
    chosen !== 'browser' &&
    (!selected || !catalog.data?.available || catalog.isFetching || catalog.isError)
  function apply(profile?: RunnerProfile) {
    if (running || unavailable) return
    session.setEnvironment(profile ? new IsolatedExecution(profile, gateway) : undefined)
    setOpen(false)
  }
  return {
    environment,
    hasMatch: !!preferred,
    running,
    catalog,
    open,
    setOpen,
    choose,
    chosen,
    selected,
    disabled: !!running || unavailable || chosen === (environment?.version ?? 'browser'),
    show: () => {
      choose(undefined)
      setOpen(true)
    },
    apply: () => apply(selected),
  }
}
