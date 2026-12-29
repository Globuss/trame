import { readable } from './labels'
import { FileSpreadsheet, SlidersHorizontal } from 'lucide-react'
import { linkedLabel, type Cell } from '@trame/domain'
import type { Session } from '@/lib/session'
import { FileButton } from '@/components/ui/file-button'
import { ParameterField } from './Parameter'
import { QualitySummary } from './quality/QualityResult'
import { executionBlocks } from '@/lib/executionPlan'
import { useMemo } from 'react'

type Props = {
  session: Session
  state: ReturnType<Session['snapshot']>
  untrusted: boolean
  upload: (cell: Cell) => void
}

export function ApplicationForm({ session, state, untrusted, upload }: Props) {
  const { doc, results, running } = state
  const fields = doc.cells.filter((c) => c.type === 'parameter' && !c.disabled)
  const files = doc.cells.filter((c) => c.type === 'data' && !c.disabled)
  const attached = (cell: Cell) => !!cell.lakeId || !!cell.source.trim() || session.hasFile(cell.id)
  const missing = files.filter((c) => !attached(c)).length
  const stale = doc.cells.some((c) => results[c.id]?.stale)
  const checks = useMemo(() => {
    const active = doc.cells.filter((c) => c.type === 'quality' && !c.disabled)
    if (!active.length) return active
    const blocks = executionBlocks(doc)
    return active.filter((c) => !blocks.has(c.id))
  }, [doc])
  return (
    <div className="mt-4 mb-6 space-y-3 animate-in fade-in duration-200 ease-paper">
      {untrusted && (
        <p className="rounded-lg border border-warning/25 bg-warning/5 px-4 py-3 text-ui text-warning">
          Aucun code exécuté à l’ouverture. Vérifiez le code en vue Édition avant le premier calcul.
        </p>
      )}
      <QualitySummary cells={checks} results={results} />
      {!!(fields.length + files.length) && (
        <section
          className="overflow-hidden rounded-lg border bg-background shadow-cell"
          aria-label="Entrées de l’application"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted px-4 py-3">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-heading">
              <SlidersHorizontal className="size-4 text-primary" />
              Entrées
            </h2>
            <p role="status" className="text-xs text-subtle">
              {running
                ? 'Calcul en cours…'
                : missing === 1
                  ? 'Un fichier à fournir'
                  : missing
                    ? missing + ' fichiers à fournir'
                    : stale
                      ? 'Les valeurs ont changé. Cliquez sur « Actualiser ».'
                      : 'Modifiez les entrées, puis actualisez les résultats.'}
            </p>
          </div>
          <div className="divide-y">
            {fields.map((cell) => (
              <div key={cell.id} id={'cell-' + cell.id}>
                <ParameterField cell={cell} session={session} disabled={!!running} />
              </div>
            ))}
            {files.map((cell) => {
              const result = results[cell.id]
              const ready = attached(cell)
              const format = linkedLabel(cell)
              const label = cell.lakeId
                ? 'Table versionnée locale'
                : !ready
                  ? format
                    ? format + ' attendu'
                    : 'CSV, TSV, Excel, JSON, GeoJSON ou SQLite'
                  : format
                    ? format + ' lié'
                    : result?.stale
                      ? 'Données modifiées'
                      : Array.isArray(result?.value)
                        ? result.value.length.toLocaleString('fr-FR') +
                          (result.value.length === 1 ? ' ligne' : ' lignes')
                        : 'Données incluses'
              return (
                <div
                  key={cell.id}
                  id={'cell-' + cell.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-ui @max-[370px]:grid-cols-[auto_minmax(0,1fr)] @max-[370px]:px-3"
                >
                  <FileSpreadsheet aria-hidden="true" className="size-4 text-muted-foreground" />
                  <div className="min-w-0 wrap-anywhere">
                    <strong className="font-medium text-heading">{readable(cell.name)}</strong>
                    <p
                      className={
                        result?.error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
                      }
                    >
                      {result?.error
                        ? (result.diagnostic?.title ?? 'Lecture du fichier impossible')
                        : label}
                    </p>
                  </div>
                  {!cell.lakeId && (
                    <FileButton
                      className="min-w-28 @max-[370px]:col-span-2"
                      replace={ready}
                      variant={ready ? 'outline' : 'default'}
                      disabled={!!running}
                      aria-label={(ready ? 'Remplacer ' : 'Charger ') + cell.name}
                      onClick={() => upload(cell)}
                    >
                      {ready ? 'Remplacer' : 'Charger'}
                    </FileButton>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
