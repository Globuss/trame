import { CircleAlert, CircleCheck, CircleDashed, CircleX, Search, TriangleAlert } from 'lucide-react'
import { parseQuality, type Cell, type QualityRule } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { tableNumber } from '@/lib/numbers'
import { qualityVerdict, type QualityVerdict } from '@/lib/quality'
import type { Output } from '@/lib/session'
import { ruleLabels } from './rules'

const states = {
  ok: { icon: CircleCheck, color: 'text-positive', label: 'Conforme', plural: 'conformes' },
  warning: { icon: TriangleAlert, color: 'text-warning', label: 'Alerte', plural: 'alertes' },
  error: { icon: CircleX, color: 'text-destructive', label: 'Erreur', plural: 'erreurs' },
  failed: {
    icon: CircleAlert,
    color: 'text-destructive',
    label: 'Calcul en échec',
    plural: 'calculs en échec',
  },
  empty: { icon: CircleDashed, color: 'text-subtle', label: 'Sans données', plural: 'sans données' },
  pending: { icon: CircleDashed, color: 'text-subtle', label: 'À actualiser', plural: 'à actualiser' },
}

function outcome(output?: Output) {
  if (!output || output.stale) return { state: 'pending' as const }
  const verdict = !output.error && qualityVerdict(output.value)
  if (!verdict) return { state: 'failed' as const }
  return { state: verdict.total ? verdict.status : ('empty' as const), verdict }
}

function Status({ state, count }: { state: keyof typeof states; count?: number }) {
  const { icon: Icon, label, plural, color } = states[state]
  return (
    <span className={'inline-flex items-center gap-1.5 font-medium ' + color}>
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {count === undefined
        ? label
        : tableNumber(count) + ' ' + (count > 1 ? plural : label.toLowerCase())}
    </span>
  )
}

export function QualitySummary({ cells, results }: { cells: Cell[]; results: Record<string, Output> }) {
  const counts = new Map<keyof typeof states, number>()
  for (const cell of cells) {
    if (cell.type !== 'quality' || cell.disabled) continue
    const { state } = outcome(results[cell.id])
    counts.set(state, (counts.get(state) ?? 0) + 1)
  }
  if (!counts.size) return null
  return (
    <section
      aria-label="Contrôles qualité"
      className="flex flex-wrap items-center gap-x-5 gap-y-2 break-inside-avoid rounded-lg border bg-background px-4 py-3 text-ui tabular-nums"
    >
      <h2 className="text-sm font-semibold text-heading">Contrôles qualité</h2>
      <div role="status" className="flex flex-wrap gap-x-4 gap-y-1">
        {Array.from(counts, ([state, count]) => (
          <Status key={state} state={state} count={count} />
        ))}
      </div>
    </section>
  )
}

function variationText({ previousVersion, version, previous, current, measure }: QualityVerdict) {
  if (previous === undefined || current === undefined || !previousVersion || !version) return ''
  const change =
    measure === null
      ? 'Pourcentage indéfini, le total précédent était nul.'
      : (measure > 0 ? '+' : '') + tableNumber(measure) + ' %'
  return (
    'De ' +
    tableNumber(previous) +
    ' en v' +
    previousVersion +
    ' à ' +
    tableNumber(current) +
    ' en v' +
    version +
    '. ' +
    change
  )
}

function details(rule: QualityRule, verdict: QualityVerdict) {
  if (rule.kind === 'variation') return variationText(verdict)
  const { total, anomalies, measure } = verdict
  const count = anomalies ? tableNumber(anomalies) : 'Aucune'
  const unit = rule.kind === 'unique' ? ' répétition' : ' anomalie'
  const summary =
    count +
    unit +
    (anomalies > 1 ? 's' : '') +
    ' sur ' +
    tableNumber(total) +
    (total === 1 ? ' ligne.' : ' lignes.')
  if (measure === null) return summary
  const labels = {
    required: measure > 1 ? ' valeurs renseignées' : ' valeur renseignée',
    unique: measure > 1 ? ' valeurs distinctes' : ' valeur distincte',
    allowed: measure > 1 ? ' valeurs acceptées' : ' valeur acceptée',
  }
  if (rule.kind === 'minimum' || rule.kind === 'maximum')
    return (
      summary +
      (rule.kind === 'minimum' ? ' Minimum observé ' : ' Maximum observé ') +
      tableNumber(measure)
    )
  return summary + ' ' + (measure ? tableNumber(measure) : 'Aucune') + labels[rule.kind]
}

type Props = { cell: Cell; output: Output; sourceName?: string; onInspect?: () => void }

export function QualityResult({ cell, output, sourceName, onInspect }: Props) {
  const { state, verdict } = outcome(output)
  const rule = parseQuality(cell.source)
  const inspect = onInspect && verdict?.anomalies && rule.kind !== 'variation'
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 break-inside-avoid px-4 py-3 text-ui tabular-nums motion-safe:animate-in motion-safe:fade-in duration-150 ease-paper print:animate-none">
      <div role="status" className="min-w-0 flex-1 basis-64 space-y-1 wrap-anywhere">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Status state={state} />
          <span className="font-medium text-heading">
            {ruleLabels[rule.kind]}
            {rule.threshold !== undefined &&
              ' ' + tableNumber(rule.threshold) + (rule.kind === 'variation' ? ' % maximum' : '')}
          </span>
          <span className="text-subtle">
            {rule.column}
            {sourceName && ' dans ' + sourceName}
            {output.lake && verdict && rule.kind !== 'variation' && ' v' + output.lake.version}
          </span>
        </div>
        {verdict && state !== 'empty' && <p className="text-subtle">{details(rule, verdict)}</p>}
      </div>
      {!!inspect && (
        <div className="min-w-0 space-y-1">
          <Button
            size="sm"
            variant="outline"
            className="h-auto max-w-full py-2 whitespace-normal"
            onClick={onInspect}
          >
            <Search aria-hidden="true" />
            Interroger les anomalies en SQL
          </Button>
          <p className="text-xs text-muted-foreground">
            20 lignes maximum{rule.kind === 'unique' && ', premières occurrences incluses'}
          </p>
        </div>
      )}
    </div>
  )
}
