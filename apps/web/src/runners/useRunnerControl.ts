import { useQuery } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import type { Session } from '@/lib/session'
import { IsolatedExecution, type RunnerProfile } from './application/execution'
import { HttpRunners } from './infrastructure/http'

const gateway = new HttpRunners()

export function useRunnerControl(session: Session) {
  const { environment, running } = useSyncExternalStore(session.subscribe, session.snapshot)
  const [open, setOpen] = useState(false)
  const [selection, choose] = useState<string>()
  // Seul le catalogue public passe par le cache. L'exécution suit le cycle du carnet.
  const catalog = useQuery({
    queryKey: ['runners', 'catalog'],
    enabled: open,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) => gateway.catalog(signal),
  })
  const chosen = selection ?? environment?.version ?? 'browser'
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
