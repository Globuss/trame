import { readable } from './labels'
import { FileSpreadsheet, ShieldAlert, SlidersHorizontal } from 'lucide-react'
import { linkedLabel, type Cell } from '@trame/domain'
import type { Output, Session } from '@/lib/session'
import { missingKernel } from '@/runners/application/capabilities'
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

function sourceStatus(cell: Cell, ready: boolean, result?: Output) {
  if (result?.error) return result.diagnostic?.title ?? 'Lecture du fichier impossible'
  if (cell.lakeId) return 'Table enregistrée sur le serveur local'
  const format = linkedLabel(cell)
  if (!ready) return format ? 'Fichier ' + format + ' attendu' : 'Fichier à choisir'
  if (format) return 'Fichier ' + format + ' chargé'
  if (result?.stale) return 'Données modifiées'
  if (!Array.isArray(result?.value)) return 'Données incluses'
  const count = result.value.length
  return count.toLocaleString('fr-FR') + (count === 1 ? ' ligne' : ' lignes')
}

function formStatus({ running, results }: Props['state'], cells: Cell[], missing: number) {
  if (running) return 'Calcul en cours…'
  if (missing) return missing === 1 ? 'Un fichier à fournir' : missing + ' fichiers à fournir'
  if (cells.some((c) => results[c.id]?.error && !results[c.id].stale))
    return 'Un calcul a échoué. Vérifiez les résultats ci-dessous.'
  if (cells.some((c) => results[c.id]?.stale))
    return 'Les valeurs ont changé. Cliquez sur « Actualiser ».'
  return cells.every((c) => results[c.id])
    ? 'Résultats à jour.'
    : 'Cliquez sur « Actualiser » pour calculer les résultats.'
}

export function ApplicationForm({ session, state, untrusted, upload }: Props) {
  const { doc, results, running, environment, interactive } = state
  const { fields, files, checks, calculations, requiresServer } = useMemo(() => {
    const blocks = executionBlocks(doc)
    const active = doc.cells.filter((cell) => !blocks.has(cell.id))
    return {
      fields: active.filter((cell) => cell.type === 'parameter'),
      files: active.filter((cell) => cell.type === 'data'),
      calculations: active.filter((cell) => cell.type !== 'markdown'),
      checks: active.filter((cell) => cell.type === 'quality'),
      requiresServer: active.some((cell) => missingKernel(cell, environment)),
    }
  }, [doc, environment])
  const attached = (cell: Cell) => !!cell.lakeId || !!cell.source.trim() || session.hasFile(cell.id)
  const missing = files.filter((c) => !attached(c)).length
  return (
    <div className="mt-4 mb-6 space-y-3 motion-safe:animate-in motion-safe:fade-in duration-200 ease-paper">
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
              {formStatus(state, calculations, missing)}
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
              const label = readable(cell.name)
              return (
                <div
                  key={cell.id}
                  id={'cell-' + cell.id}
                  tabIndex={-1}
                  className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-ui @max-[370px]:grid-cols-[auto_minmax(0,1fr)] @max-[370px]:px-3"
                >
                  <FileSpreadsheet aria-hidden="true" className="size-4 text-muted-foreground" />
                  <div className="min-w-0 wrap-anywhere">
                    <strong className="font-medium text-heading">{label}</strong>
                    <p
                      className={
                        result?.error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
                      }
                    >
                      {sourceStatus(cell, ready, result)}
                    </p>
                  </div>
                  {!cell.lakeId && (
                    <FileButton
                      className="min-w-28 @max-[370px]:col-span-2"
                      replace={ready}
                      variant={ready ? 'outline' : 'default'}
                      disabled={!!running}
                      aria-label={(ready ? 'Remplacer ' : 'Charger ') + label}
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
      {untrusted && (
        <p className="flex items-start gap-2 text-ui text-subtle">
          <ShieldAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
          Trame demandera votre accord avant le premier calcul. Continuez uniquement si vous faites
          confiance à la personne qui a créé ce carnet.
        </p>
      )}
      {requiresServer && (
        <p className="text-ui text-warning">
          {environment
            ? 'Certains calculs sont indisponibles. Revenez au carnet pour changer le mode de calcul.'
            : 'Certains calculs nécessitent votre autorisation pour envoyer les données au serveur local.'}
        </p>
      )}
      {environment && (
        <p className="text-xs text-subtle">
          Le serveur local reçoit les instructions de calcul et leurs données, y compris les fichiers
          liés.
        </p>
      )}
      {interactive && (
        <p className="text-xs text-subtle">Chaque actualisation relance tous les calculs.</p>
      )}
    </div>
  )
}
