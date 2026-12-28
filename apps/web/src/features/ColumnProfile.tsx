import { useMemo, useState } from 'react'
import { columnsOf } from '@/lib/sql-query'
import { describeValue } from '@/lib/dynamic'
import { Select } from '@/components/ui/select'

type Row = Record<string, unknown>
export function profileColumn(rows: Row[], key: string) {
  const distinct = new Set<unknown>()
  let missing = 0,
    complex = false
  const numeric: number[] = []
  for (const row of rows) {
    const value = Object.hasOwn(row, key) ? row[key] : null
    if (value == null || value === '') {
      missing++
      continue
    }
    if (typeof value === 'object') complex = true
    else distinct.add(value)
    if (typeof value === 'number' && Number.isFinite(value)) numeric.push(value)
  }
  const n = numeric.length
  const summary = { missing, distinct: complex ? undefined : distinct.size, numericCount: n }
  // Ne pas faire passer une colonne d'identifiants mixtes pour une mesure.
  // Les cellules vides ne participent pas au calcul de la majorité.
  if (n * 2 <= rows.length - missing) return summary
  numeric.sort((a, b) => a - b)
  const mid = Math.floor(n / 2)
  return {
    ...summary,
    stats: {
      Minimum: numeric[0],
      Médiane: n % 2 ? numeric[mid] : numeric[mid - 1] / 2 + numeric[mid] / 2,
      Moyenne: numeric.reduce((total, x) => total + x / n, 0),
      Maximum: numeric[n - 1],
    },
  }
}

export function ColumnProfile({ rows, preview }: { rows: Row[]; preview?: string }) {
  const columns = useMemo(() => columnsOf(rows), [rows])
  const [chosen, setChosen] = useState<string>()
  const key = chosen ?? columns.find((c) => c.kind === 'Nombre')?.name ?? columns[0]?.name
  const info = useMemo(() => profileColumn(rows, key), [rows, key])
  if (!columns.length) return null
  return (
    <section className="mt-4 border-t pt-4">
      <Select
        label="Analyser une colonne"
        value={key}
        onValueChange={setChosen}
        options={columns.map((c) => ({ value: c.name, label: c.name + ' (' + c.kind + ')' }))}
      />
      <p className="my-2 text-xs text-muted-foreground">
        {describeValue(rows)}{' '}
        {preview ? 'dans l’aperçu ' + preview + ' uniquement' : 'dans le tableau complet'}
      </p>
      <dl className="divide-y text-xs tabular-nums">
        {Object.entries({
          'Valeurs manquantes': info.missing,
          'Valeurs distinctes': info.distinct,
          'Valeurs numériques': info.numericCount
            ? describeValue(info.numericCount) + ' sur ' + describeValue(rows.length)
            : undefined,
          ...('stats' in info ? info.stats : {}),
        }).map(
          ([label, v]) =>
            v !== undefined && (
              <div className="flex items-center justify-between gap-2 py-1.5" key={label}>
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium">
                  {typeof v === 'number' && !Number.isFinite(v) ? 'Hors plage' : describeValue(v)}
                </dd>
              </div>
            ),
        )}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        {'stats' in info
          ? 'Seuls les nombres entrent dans le calcul de la moyenne, de la médiane et des extrêmes.'
          : info.numericCount
            ? 'Les statistiques s’affichent quand les nombres sont majoritaires parmi les valeurs renseignées.'
            : 'Les valeurs absentes, nulles et les textes vides sont exclus des calculs.'}
      </p>
    </section>
  )
}
