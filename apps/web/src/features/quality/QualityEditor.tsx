import { useMemo, useState } from 'react'
import { parseQuality, type Cell, type QualityRule } from '@trame/domain'
import { columnLabels } from '../labels'
import { formField } from '@/components/ui/notebook'
import { Select } from '@/components/ui/select'
import type { Output } from '@/lib/session'
import { qualityColumns, qualitySources, ruleHints, ruleLabels } from './rules'

type Props = {
  cell: Cell
  cells: Cell[]
  results: Record<string, Output>
  onUpdate: (patch: Pick<Cell, 'source' | 'dependsOn'>) => void
}

function AllowedValues({ values, change }: { values: string[]; change: (values: string[]) => void }) {
  // Conserver les lignes en cours de saisie sans publier de doublon ni
  // ajouter implicitement la chaîne vide quand on termine par Entrée.
  const [draft, setDraft] = useState<{ text: string; saved: string }>()
  const [error, setError] = useState('')
  const lines = values.filter(Boolean).join('\n')
  const empty = values.includes('')
  function write(text: string, allowEmpty: boolean) {
    const list = [...new Set(text.split('\n').filter(Boolean))]
    if (allowEmpty) list.push('')
    if (list.length > 100 || list.some((v) => v.length > 120 || v.includes('\0'))) {
      setError('Saisie refusée. Utilisez au plus 100 valeurs de 120 caractères chacune.')
      return
    }
    setError('')
    setDraft({ text, saved: list.filter(Boolean).join('\n') })
    change(list)
  }
  return (
    <div className="space-y-2 motion-safe:animate-in motion-safe:fade-in duration-150 ease-paper">
      <label className={formField}>
        Valeurs autorisées, une par ligne
        <textarea
          className="mt-1.5 block w-full rounded-md border border-input bg-background px-2.5 py-2 font-normal text-secondary-foreground"
          rows={3}
          value={draft?.saved === lines ? draft.text : lines}
          onChange={(event) => write(event.target.value, empty)}
          onBlur={() => setDraft(undefined)}
        />
      </label>
      <label className="flex items-center gap-2 text-ui">
        <input
          type="checkbox"
          checked={empty}
          onChange={(event) => write(lines, event.target.checked)}
        />
        Autoriser le texte vide
      </label>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

export function QualityEditor({ cell, cells, results, onUpdate }: Props) {
  const rule = parseQuality(cell.source)
  const sources = useMemo(() => qualitySources(cells, cell.id), [cells, cell.id])
  const source = sources.find((candidate) => candidate.id === cell.dependsOn[0])
  const result = source && results[source.id]
  const columns = useMemo(() => qualityColumns(result), [result])
  const labels = useMemo(() => columnLabels(columns), [columns])
  const missing = rule.column && columns.length && !columns.some((c) => c.name === rule.column)
  const variation = rule.kind === 'variation'

  function save(next: QualityRule, dependsOn = cell.dependsOn) {
    const source = JSON.stringify(next)
    if (source !== cell.source || dependsOn !== cell.dependsOn) onUpdate({ source, dependsOn })
  }

  return (
    <div className="space-y-3 bg-editor p-4 @max-[545px]:p-3">
      <div className="grid gap-3 @min-[445px]:grid-cols-2 @min-[800px]:grid-cols-[1fr_1fr_1.2fr_0.85fr]">
        <Select
          label="Table à vérifier"
          value={source?.id ?? ''}
          disabled={!sources.length}
          options={sources.map((c) => ({
            value: c.id,
            label: c.name + (c.disabled ? ' (désactivée)' : ''),
            disabled: !!c.disabled,
          }))}
          onValueChange={(id) => save({ ...rule, column: '' }, [id])}
        />
        {columns.length ? (
          <Select
            label="Colonne"
            value={rule.column}
            options={columns.map(({ name }, index) => ({
              label: labels[index],
              value: name,
              disabled: !name || name.length > 512,
            }))}
            onValueChange={(column) => save({ ...rule, column })}
          />
        ) : (
          <label className={formField}>
            Colonne
            <input
              type="text"
              maxLength={512}
              disabled={!source}
              value={rule.column}
              placeholder="Nom exact"
              onChange={(event) => save({ ...rule, column: event.target.value })}
            />
          </label>
        )}
        <Select
          label="Règle"
          value={rule.kind}
          options={Object.entries(ruleLabels)
            .filter(([kind]) => kind !== 'variation' || source?.lakeId || variation)
            .map(([value, label]) => ({ value, label }))}
          onValueChange={(value) => {
            const kind = value as QualityRule['kind']
            save({
              column: rule.column,
              severity: rule.severity,
              kind,
              ...(kind === 'variation' && { threshold: 20 }),
            })
          }}
        />
        <Select
          label="En cas d’écart"
          value={rule.severity}
          options={[
            { value: 'warning', label: 'Alerte' },
            { value: 'error', label: 'Erreur' },
          ]}
          onValueChange={(value) => save({ ...rule, severity: value === 'error' ? 'error' : 'warning' })}
        />
      </div>
      {rule.kind === 'allowed' && (
        <AllowedValues values={rule.values ?? []} change={(values) => save({ ...rule, values })} />
      )}
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        {(rule.kind === 'minimum' || rule.kind === 'maximum' || variation) && (
          <label
            className={
              formField +
              ' w-44 max-w-full motion-safe:animate-in motion-safe:fade-in duration-150 ease-paper'
            }
          >
            {variation ? 'Écart maximal (%)' : 'Seuil inclus'}
            <input
              type="number"
              step="any"
              min={variation ? 0 : Number.MIN_SAFE_INTEGER}
              max={Number.MAX_SAFE_INTEGER}
              value={rule.threshold ?? ''}
              onChange={(event) => {
                const field = event.target
                if (field.validity.valid)
                  save({ ...rule, threshold: field.value === '' ? undefined : field.valueAsNumber })
              }}
            />
          </label>
        )}
        <p
          role="status"
          className="min-w-0 flex-1 basis-56 text-xs leading-relaxed text-muted-foreground"
        >
          {!sources.length
            ? 'Ajoutez une table ou une requête dans le carnet pour commencer.'
            : !source
              ? 'Choisissez la table ou la vue à contrôler.'
              : variation && !source.lakeId
                ? 'La variation nécessite une table versionnée. Changez de table ou de règle.'
                : missing
                  ? 'Cette colonne est introuvable. Choisissez une colonne disponible.'
                  : !columns.length && !rule.column
                    ? 'Exécutez la source pour choisir une colonne ou saisissez son nom exact.'
                    : ruleHints[rule.kind]}
        </p>
      </div>
    </div>
  )
}
