import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, Database } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import type { Row } from '@/lib/tableBounds'
import { DataTable } from '../table/DataTable'

export type LoadAnomalies = (signal: AbortSignal) => Promise<Row[]>

type Props = {
  column: string
  duplicates: boolean
  load: LoadAnomalies
  onSql?: () => void
}

type Detail = 'loading' | 'failed' | Row[]

// Ces lignes peuvent être sensibles. Elles restent dans le composant ouvert,
// sans passer par le cache de requêtes, les sauvegardes ni le registre.
export function QualityAnomalies({ column, duplicates, load, onSql }: Props) {
  const panel = useId()
  const request = useRef<AbortController | null>(null)
  const [detail, setDetail] = useState<Detail>()
  const open = detail !== undefined
  useEffect(() => () => request.current?.abort(), [])

  async function show() {
    const controller = new AbortController()
    request.current = controller
    setDetail('loading')
    try {
      const rows = await load(controller.signal)
      if (!controller.signal.aborted) setDetail(rows)
    } catch {
      if (!controller.signal.aborted) setDetail('failed')
    }
  }

  function close() {
    request.current?.abort()
    setDetail(undefined)
  }

  return (
    <>
      <div className="mt-2 flex max-w-full flex-wrap items-center gap-1 print:hidden">
        <Button
          size="sm"
          className="h-auto min-h-8 max-w-full whitespace-normal"
          aria-expanded={open}
          aria-controls={panel}
          onClick={open ? close : show}
        >
          {open ? 'Masquer les anomalies' : 'Voir les anomalies (20 max.)'}
          <ChevronDown
            aria-hidden="true"
            className="in-aria-expanded:rotate-180 motion-safe:transition-transform motion-safe:duration-200"
          />
        </Button>
        {onSql && (
          <Button size="sm" variant="ghost" onClick={onSql}>
            <Database aria-hidden="true" /> Ouvrir en SQL
          </Button>
        )}
      </div>
      <div className="w-full min-w-0 print:hidden">
        <Disclosure open={open} id={panel}>
          <div className="mt-3 overflow-hidden rounded-md border">
            {detail === 'loading' && (
              <p role="status" className="p-3 text-subtle">
                Recherche des lignes concernées…
              </p>
            )}
            {detail === 'failed' && (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-3">
                <p>Impossible de lire ces lignes. Vérifiez que la source est toujours disponible.</p>
                <Button size="sm" variant="outline" onClick={show}>
                  Réessayer
                </Button>
              </div>
            )}
            {duplicates && Array.isArray(detail) && (
              <p className="px-3 py-2 text-xs text-subtle">
                Les doublons apparaissent avec leur première occurrence, dans la limite de 20 lignes.
              </p>
            )}
            {Array.isArray(detail) && (
              <DataTable
                name="anomalies"
                accessibleName="Lignes en anomalie"
                displayNames
                rows={detail}
                highlight={column}
                pageSize={20}
                preview="des anomalies"
              />
            )}
          </div>
        </Disclosure>
      </div>
    </>
  )
}
