import { useEffect, useReducer, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { LakeChange, LakeResult, LinkedFileFormat } from '@trame/execution-contract'
import { lake } from '@/lake/storage'

type Snapshot = { table: LakeResult; query?: string }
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
export function useLake(binding: string) {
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
  function read(version?: number, query?: string) {
    request.mutate(async () => ({ table: await lake.read(binding, version, query), query }))
  }
  return {
    open,
    current,
    bound,
    enabled,
    busy: request.isPending,
    error: request.error,
    toggle() {
      if (request.isPending) return
      request.reset()
      show(undefined)
      setOpen(!open)
      if (!open && bound && enabled.data) read()
    },
    create(file: File, format: LinkedFileFormat) {
      request.mutate(async () => ({ table: await lake.create(binding, file, format) }))
    },
    read,
    replace(change: Replacement) {
      const table = current?.table
      if (!table || table.version !== table.versions[0]) return
      const update = { ...change, expected: table.version, operationId: crypto.randomUUID() }
      request.mutate(async () => ({ table: await lake.replace(binding, update) }))
    },
    remove() {
      request.mutate(async () => {
        await lake.remove(binding)
        return undefined
      })
    },
  }
}

export type LakeState = ReturnType<typeof useLake>
