import * as ui from '@/components/ui/notebook'
import { useId, useMemo, useState } from 'react'
import { ListFilter, Play, X } from 'lucide-react'
import type { Cell, RevisionRegistry } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { calculations, columnsOf, isQueryVersion, makeQuery, type Calculation } from '@/lib/sql-query'
import { asError, type Output } from '@/lib/session'
import { asTable } from '@/lib/tabular'
import { Modal } from './Panels'
import { IconButton } from './Common'
import { SqlVersionField } from './SqlVersionField'

export const sqlEngines = { sqlite: 'SQLite', duckdb: 'DuckDB' } as const
export type SqlEngine = keyof typeof sqlEngines

export function SqlEngineField({
  engine,
  onChange,
  requireDuckDB = false,
}: {
  engine: SqlEngine
  onChange: (engine: SqlEngine) => void
  requireDuckDB?: boolean
}) {
  const id = useId()
  return (
    <fieldset
      className="min-w-0 text-ui [&_legend]:font-medium [&>div]:my-1.5 [&>div]:grid [&>div]:grid-cols-2 [&>div]:gap-1 [&>div]:rounded-lg [&>div]:border [&>div]:border-input [&>div]:p-1 [&_label]:flex [&_label]:min-h-8 [&_label]:cursor-pointer [&_label]:items-center [&_label]:justify-center [&_label]:gap-2 [&_label]:rounded-md [&_label]:font-medium [&_label]:text-subtle [&_label:hover]:bg-paper [&_label:has(:checked)]:bg-active [&_label:has(:checked)]:text-accent-foreground [&_label:has(:disabled)]:cursor-not-allowed [&_label:has(:disabled)]:text-muted-foreground [&_p]:text-xs"
      aria-describedby={id}
    >
      <legend>Moteur SQL</legend>
      <div>
        {(Object.keys(sqlEngines) as SqlEngine[]).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={id}
              value={value}
              checked={engine === value}
              disabled={value === 'sqlite' && requireDuckDB}
              onChange={() => onChange(value)}
            />
            {sqlEngines[value]}
          </label>
        ))}
      </div>
      <p className={ui.muted} id={id} aria-live="polite">
        {requireDuckDB
          ? 'Cette source Parquet nécessite DuckDB. Chaque requête est isolée.'
          : engine === 'duckdb'
            ? 'Analyse en mémoire avec médiane. Chaque requête reste isolée, même en mode interactif.'
            : 'Moteur par défaut. En mode interactif, les tables créées restent disponibles.'}
      </p>
    </fieldset>
  )
}

type QueryDialogProps = {
  table: Cell
  registry: RevisionRegistry
  output?: Output
  initialRevision?: number
  close: () => void
  create: (source: string, run: boolean, engine: SqlEngine) => void
}

export function QueryDialog({
  table,
  registry,
  output,
  initialRevision,
  close,
  create,
}: QueryDialogProps) {
  const [revision, setRevision] = useState(initialRevision)
  const [engine, setEngine] = useState<SqlEngine>(table.parquet ? 'duckdb' : (table.engine ?? 'sqlite'))
  const current = useMemo(
    () => (output?.revision && !output.stale && !output.error ? asTable(output.value) : null),
    [output],
  )
  const history = useMemo(
    () => (table.parquet ? [] : registry.history(table.id)),
    [table.id, table.parquet, registry, registry.generation],
  )
  // Seul le tableau choisi est décodé. Les autres versions restent des métadonnées.
  const rows = useMemo(() => {
    if (revision === undefined) return current
    if (table.parquet) return null
    const entry = registry.get(table.id, revision)
    if (!isQueryVersion(entry)) return null
    return output?.revision === revision && current ? current : asTable(entry.value)
  }, [table.id, table.parquet, registry, registry.generation, revision, current, output?.revision])
  return (
    <Modal
      title="Interroger en SQL"
      close={close}
      body={'Une nouvelle cellule interrogera le tableau « ' + table.name + ' ».'}
    >
      {!table.parquet && (
        <SqlVersionField
          history={history}
          revision={revision}
          latest={current?.length ? output?.revision : undefined}
          onChange={setRevision}
        />
      )}
      {rows?.length ? (
        <QueryForm
          key={revision ?? 'latest'}
          name={table.name}
          rows={rows}
          revision={revision}
          requireDuckDB={table.parquet}
          engine={engine}
          setEngine={setEngine}
          create={create}
        />
      ) : (
        <p role="alert" className="text-sm text-destructive">
          Aucun tableau exploitable pour cette version. Choisissez une autre version ou actualisez la
          source.
        </p>
      )}
    </Modal>
  )
}

function QueryForm({
  name,
  rows,
  revision,
  requireDuckDB,
  engine,
  setEngine,
  create,
}: {
  name: string
  rows: Record<string, unknown>[]
  revision?: number
  requireDuckDB?: boolean
  engine: SqlEngine
  setEngine: (engine: SqlEngine) => void
  create: QueryDialogProps['create']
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
    sql = makeQuery(name, columns, { calculation, measure, group, filter, engine, revision })
  } catch (e) {
    error = asError(e)
  }
  return (
    <>
      <div className="grid min-w-0 grid-cols-1 gap-2.5 [&_:is(select,input,button,summary)]:scroll-mb-28 [&_label]:flex-[1_1_132px]">
        <details className={ui.queryFields}>
          <summary>
            {requireDuckDB && 'Aperçu de '}
            {rows.length.toLocaleString('fr-FR')} ligne{rows.length > 1 ? 's' : ''} et {columns.length}{' '}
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
        {requireDuckDB && (
          <p className={ui.muted}>
            Les types sont déduits de l’aperçu. Le calcul porte sur le fichier complet.
          </p>
        )}
        <SqlEngineField engine={engine} onChange={setEngine} requireDuckDB={requireDuckDB} />
        <div className="flex flex-wrap gap-3">
          <label className={ui.formField}>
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
                  disabled={
                    (!measures.length && !['rows', 'count'].includes(key)) ||
                    (key === 'median' && engine !== 'duckdb')
                  }
                >
                  {key === 'median' && engine !== 'duckdb' ? 'Médiane (DuckDB)' : title}
                </option>
              ))}
            </select>
          </label>
          {needsNumber && (
            <label className={ui.formField}>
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
          <label className={ui.formField}>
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
            <label className={ui.formField}>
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
            <label className={ui.formField + ' ' + 'flex-[0_0_75px]!'}>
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
            <label className={ui.formField}>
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
          <pre className={ui.queryPreview} aria-label="Requête SQL">
            {sql}
          </pre>
        )}
        {(calculation === 'rows' || group) && (
          <p className={ui.muted}>Affichage limité aux 100 premiers résultats.</p>
        )}
      </div>
      <DialogFooter className={ui.queryFooter}>
        <Button variant="outline" disabled={!sql} onClick={() => create(sql, false, engine)}>
          Créer sans exécuter
        </Button>
        <Button disabled={!sql} onClick={() => create(sql, true, engine)}>
          <Play /> Créer et exécuter
        </Button>
      </DialogFooter>
    </>
  )
}
