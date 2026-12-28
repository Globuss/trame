import { linkedFormat } from '@trame/domain'
import { useQuery } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import type { Cell } from '@trame/domain'
import type { Session } from '@/lib/session'
import { executionBlocks } from '@/lib/executionPlan'
import { IsolatedExecution, type RunnerProfile } from './application/execution'
import {
  browserCompatible,
  callsPython,
  callsRust,
  compatibleProfiles,
} from './application/capabilities'
import { HttpRunners } from './infrastructure/http'

const gateway = new HttpRunners()

function useCatalog(open: boolean) {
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
  const ready =
    !!catalog.data?.enabled &&
    catalog.data.available &&
    !catalog.isError &&
    !catalog.isFetching &&
    !catalog.isPaused
  return { catalog, ready }
}

export function useRunWithProfile(session: Session, cells: Cell[]) {
  const { running, environment } = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot,
  )
  const [selection, choose] = useState<string>()
  const { catalog, ready } = useCatalog(true)
  const hasFiles = cells.some((cell) => linkedFormat(cell))
  const profiles = ready && catalog.data ? compatibleProfiles(cells, catalog.data.profiles) : []
  const selected =
    profiles.find((profile) => profile.version === selection) ??
    profiles.find((profile) => profile.id === environment?.id) ??
    profiles[0]
  function apply() {
    if (!selected || session.snapshot().running) return false
    session.setEnvironment(new IsolatedExecution(selected, gateway))
    return true
  }
  return {
    environment,
    catalog,
    ready,
    hasFiles,
    profiles,
    selected,
    choose,
    disabled: !!running || !selected,
    apply,
  }
}

export function useRunnerControl(session: Session, inline = false) {
  const { environment, running, doc } = useSyncExternalStore(session.subscribe, session.snapshot)
  const [open, setOpen] = useState(false)
  const [selection, choose] = useState<string>()
  const { catalog, ready } = useCatalog(open)
  const blocked = open && executionBlocks(doc)
  const cells = blocked && blocked.size ? doc.cells.filter((c) => !blocked.has(c.id)) : doc.cells
  const recommended =
    inline && open && catalog.data?.available
      ? compatibleProfiles(cells, catalog.data.profiles)[0]
      : undefined
  const preferred = inline && open && browserCompatible(cells) ? 'browser' : recommended?.version
  const current = catalog.data?.profiles.find((p) => p.id === environment?.id)
  const chosen = selection ?? preferred ?? current?.version ?? environment?.version ?? 'browser'
  const selected = catalog.data?.profiles.find((p) => p.version === chosen)
  const unavailable = chosen !== 'browser' && (!selected || !ready)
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
    ready,
    open,
    setOpen,
    choose,
    chosen,
    selected,
    missingPythonCalls: !!(open && selected && !selected.pythonFunctions && cells.some(callsPython)),
    missingRustCalls: !!(open && selected && !selected.rustFunctions && cells.some(callsRust)),
    disabled: !!running || unavailable || chosen === (environment?.version ?? 'browser'),
    show: () => {
      choose(undefined)
      setOpen(true)
    },
    apply: () => apply(selected),
  }
}
