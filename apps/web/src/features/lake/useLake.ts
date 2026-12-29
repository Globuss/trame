import { useEffect, useReducer, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { Cell } from '@trame/domain'
import type { LakeChange, LakeResult, LinkedFileFormat } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import type { Session } from '@/lib/session'
import { compareVersions, type Comparison } from '@/lake/compareVersions'

type Snapshot = { table: LakeResult; identity: string; comparison?: Comparison }
type Replacement = Pick<LakeChange, 'column' | 'from' | 'to'>

// Une autre fenêtre peut avoir remplacé la copie pendant une lecture.
// Remonter le panneau annule aussi toute confirmation de suppression en attente.
export function useBindingGeneration(binding: string, active: boolean) {
  const [generation, reset] = useReducer((n: number) => n + 1, 0)
  useEffect(() => {
    if (active) return lake.subscribe(binding, reset)
  }, [active, binding])
  return generation
}

// Seule la capacité publique est mise en cache. Chaque lecture d'une table
// privée part d'un clic, y compris à la réouverture d'un carnet sauvegardé.
export function useLake(binding: string, session: Session, cell: Cell, running: boolean) {
  const [open, setOpen] = useState(false)
  const [current, show] = useState<Snapshot>()
  const enabled = useQuery({
    queryKey: ['lake', 'enabled'],
    queryFn: () => lake.enabled(),
    staleTime: 60_000,
    retry: false,
  })
  const request = useMutation({
    mutationFn: (command: () => Promise<Snapshot | undefined>) => command(),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    onSuccess(snapshot) {
      show(snapshot)
      if (!snapshot) setOpen(false)
    },
  })
  const bound = lake.has(binding)
  const busy = request.isPending || running

  function activate(snapshot: Snapshot) {
    const actual = session.snapshot().doc.cells.find((c) => c.id === cell.id)
    if (
      !actual ||
      actual.lakeId !== cell.lakeId ||
      (actual.lakeId && actual.lakeId !== snapshot.identity)
    )
      throw new Error('La source a changé. Rouvrez « Historique des données ».')
    session.activateVersionedTable(cell.id, snapshot.identity, snapshot.table)
    return snapshot
  }

  function read(version?: number, attach = !!cell.lakeId) {
    request.mutate(async () => {
      const identity = cell.lakeId ?? current?.identity ?? (await lake.identity(binding))
      const table = await lake.read(binding, version, undefined, identity)
      const snapshot = { table, identity }
      // Parcourir l’historique ne change jamais la version utilisée dans le carnet.
      return attach && table.version === table.versions[0] ? activate(snapshot) : snapshot
    })
  }

  return {
    open,
    current,
    bound,
    enabled,
    busy,
    pending: request.isPending,
    error: request.error,
    toggle() {
      if (busy) return
      request.reset()
      show(undefined)
      setOpen(!open)
      if (!open && bound && enabled.data) read()
    },
    create(file: File, format: LinkedFileFormat) {
      request.mutate(async () => {
        const table = await lake.create(binding, file, format)
        const identity = await lake.identity(binding)
        if (session.linkedFile(cell.id) !== file)
          throw new Error('Le fichier a changé. Vérifiez la table avant de l’utiliser.')
        return activate({ table, identity })
      })
    },
    activateTable() {
      if (current && !cell.lakeId) read(undefined, true)
    },
    restoreFile() {
      request.mutate(async () => {
        session.restoreLinkedFile(cell.id)
        return undefined
      })
    },
    read,
    compare() {
      if (!current) return
      if (current.comparison) {
        show({ ...current, comparison: undefined })
        return
      }
      request.mutate(async () => ({
        ...current,
        comparison: await compareVersions(binding, current.identity, current.table),
      }))
    },
    replace(change: Replacement) {
      if (!current || current.table.version !== current.table.versions[0]) return
      const { identity, table } = current
      const update = { ...change, expected: table.version, operationId: crypto.randomUUID() }
      request.mutate(async () => {
        const next = await lake.replace(binding, update, identity)
        const snapshot = { table: next, identity }
        return cell.lakeId && next.changed ? activate(snapshot) : snapshot
      })
    },
    remove() {
      request.mutate(async () => {
        await lake.remove(binding, cell.lakeId ?? current?.identity)
        if (cell.lakeId) session.lostVersionedTable(cell.id)
        return undefined
      })
    },
  }
}

export type LakeState = ReturnType<typeof useLake>
