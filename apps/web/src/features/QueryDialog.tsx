import { useMemo, useState } from 'react'
import { ListFilter, Play, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { calculations, columnsOf, makeQuery, type Calculation } from '@/lib/sql-query'
import { asError } from '@/lib/session'
import { Modal } from './Panels'
import { IconButton } from './Common'

export function QueryDialog({
  name,
  rows,
  close,
  create,
}: {
  name: string
  rows: Record<string, unknown>[]
  close: () => void
  create: (source: string, run: boolean) => void
}) {
  const columns = useMemo(() => columnsOf(rows), [rows])
  const measures = columns.filter((c) => c.kind === 'Nombre')
  const filters = columns.filter((c) => c.kind === 'Nombre' || c.kind === 'Texte')
  const [calculation, choose] = useState<Calculation>('rows')
  const [measure, setMeasure] = useState(measures[0]?.name)
  const [group, setGroup] = useState('')
  const [filter, setFilter] = useState<{ column: string; comparison: string; value: string }>()
  const numericFilter = filters.find((c) => c.name === filter?.column)?.kind === 'Nombre'
  const needsNumber = calculation !== 'rows' && calculation !== 'count'
  let sql = '',
    error = ''
  try {
    sql = makeQuery(name, columns, { calculation, measure, group, filter })
  } catch (e) {
    error = asError(e)
  }
  return (
    <Modal
      title="Interroger en SQL"
      close={close}
      body={
        'La table « ' +
        name +
        ' » sera liée à une nouvelle cellule. Vous pourrez modifier la requête à tout moment.'
      }
    >
      <div className="query-builder">
        <details className="query-fields">
          <summary>
            {rows.length.toLocaleString('fr-FR')} ligne{rows.length > 1 ? 's' : ''} · {columns.length}{' '}
            colonne{columns.length > 1 ? 's' : ''}
          </summary>
          <dl>
            {columns.map((c) => (
              <div key={c.name}>
                <dt>{c.name}</dt>
                <dd>{c.kind}</dd>
              </div>
            ))}
          </dl>
        </details>
        <div className="flex flex-wrap gap-3">
          <label className="form-field">
            Résultat
            <select
              value={calculation}
              onChange={(e) => {
                choose(e.target.value as Calculation)
                setGroup('')
              }}
            >
              {Object.entries(calculations).map(([key, title]) => (
                <option
                  key={key}
                  value={key}
                  disabled={!measures.length && !['rows', 'count'].includes(key)}
                >
                  {title}
                </option>
              ))}
            </select>
          </label>
          {needsNumber && (
            <label className="form-field">
              Colonne
              <select value={measure} onChange={(e) => setMeasure(e.target.value)}>
                {measures.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {calculation !== 'rows' && (
          <label className="form-field">
            Regrouper par
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">Aucun regroupement</option>
              {columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!filter && !!filters.length && (
          <Button
            size="sm"
            className="justify-self-start text-primary"
            variant="ghost"
            onClick={() => setFilter({ column: filters[0].name, comparison: '=', value: '' })}
          >
            <ListFilter /> Ajouter un filtre
          </Button>
        )}
        {filter && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="form-field">
              Filtrer sur
              <select
                value={filter.column}
                onChange={(e) => setFilter({ column: e.target.value, comparison: '=', value: '' })}
              >
                {filters.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field query-op">
              Condition
              <select
                value={filter.comparison}
                onChange={(e) => setFilter({ ...filter, comparison: e.target.value })}
              >
                {(numericFilter ? ['=', '<>', '>', '>=', '<', '<='] : ['=', '<>']).map((op) => (
                  <option key={op} value={op}>
                    {op === '<>' ? '≠' : op}
                  </option>
                ))}
              </select>
            </label>
            <label className="form-field">
              Valeur
              <input
                value={filter.value}
                maxLength={1024}
                autoComplete="off"
                inputMode={numericFilter ? 'decimal' : 'text'}
                onChange={(e) => setFilter({ ...filter, value: e.target.value })}
              />
            </label>
            <IconButton label="Retirer le filtre" onClick={() => setFilter(undefined)}>
              <X />
            </IconButton>
          </div>
        )}
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : (
          <pre className="query-preview" aria-label="Requête SQL">
            {sql}
          </pre>
        )}
        {(calculation === 'rows' || group) && (
          <p className="muted">Affichage limité aux 100 premiers résultats.</p>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={!sql} onClick={() => create(sql, false)}>
          Créer sans exécuter
        </Button>
        <Button disabled={!sql} onClick={() => create(sql, true)}>
          <Play /> Créer et exécuter
        </Button>
      </DialogFooter>
    </Modal>
  )
}
