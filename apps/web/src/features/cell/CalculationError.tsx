import { CircleAlert, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Output } from '@/lib/session'

export function CalculationError({
  output,
  reading,
  application,
  onEnableView,
}: {
  output: Output
  reading: boolean
  application?: boolean
  onEnableView?: () => void
}) {
  if (!output.error || output.stale) return null
  return (
    <div
      role="alert"
      data-cell-error=""
      tabIndex={-1}
      className="flex min-w-0 items-start gap-2.5 border-t border-negative/20 bg-loss-bg px-4 py-3.5 text-ui text-negative focus-visible:-outline-offset-2 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1 wrap-anywhere">
        <p className="font-semibold">{output.diagnostic?.title ?? 'Calcul interrompu'}</p>
        <p className="mt-1 text-cell text-subtle">
          {application
            ? 'Vérifiez les données fournies puis actualisez les résultats. Si le problème persiste, contactez la personne qui a créé ce carnet.'
            : (output.diagnostic?.hint ?? 'Consultez la cellule en vue Édition.')}
        </p>
        {!reading && output.diagnostic?.viewSuggested && onEnableView ? (
          <Button type="button" className="mt-2" size="sm" onClick={onEnableView}>
            <Table2 />
            Utiliser comme vue
          </Button>
        ) : (
          !reading && (
            <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-negative/15 bg-background/70 px-3 py-2 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground">
              {output.error}
            </pre>
          )
        )}
      </div>
    </div>
  )
}
