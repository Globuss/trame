import * as ui from '@/components/ui/notebook'
import { useId, useMemo, useState } from 'react'
import { ListFilter, Play, X } from 'lucide-react'
import type { Cell, RevisionRegistry } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { Summary } from '@/components/ui/disclosure'
import { DialogFooter } from '@/components/ui/dialog'
import {
  calculations,
  columnsOf,
  isQueryVersion,
  isSqlPreview,
  makeQuery,
  type Calculation,
} from '@/lib/sql-query'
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
          ? 'DuckDB lit les vues et les fichiers liés sans modifier leurs données.'
          : engine === 'duckdb'
            ? 'Les écritures sur une table du carnet créent une nouvelle version dans cet onglet.'
            : 'Moteur par défaut. Dans le navigateur, le mode interactif conserve les tables créées.'}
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
  // Une ancienne révision complète reste disponible même si le dernier calcul
  // est désormais consultable sous forme de vue.
  const view = table.view || (revision === undefined && output?.view)
  const preview = view || isSqlPreview(table)
  const [engine, setEngine] = useState<SqlEngine>(table.engine ?? 'sqlite')
  const current = useMemo(
    () => (output?.revision && !output.stale && !output.error ? asTable(output.value) : null),
    [output],
  )
  const history = useMemo(
    () => (preview ? [] : registry.history(table.id)),
    [table.id, preview, registry, registry.generation],
  )
  // Seul le tableau choisi est décodé. Les autres versions restent des métadonnées.
  const { rows, emptySchema } = useMemo(() => {
    if (revision === undefined || table.lakeId)
      return { rows: current, emptySchema: output?.emptySchema }
    const entry = preview ? undefined : registry.get(table.id, revision)
    if (!isQueryVersion(entry)) return { rows: null }
    const rows = output?.revision === revision && current ? current : asTable(entry.value)
    return { rows, emptySchema: entry.emptySchema }
  }, [table.id, table.lakeId, preview, registry, registry.generation, revision, current, output])
  return (
    <Modal
      title="Interroger en SQL"
      close={close}
      body={
        'Une nouvelle cellule interrogera ' +
        (view ? 'la vue' : 'le tableau') +
        ' « ' +
        table.name +
        ' ».'
      }
    >
      {(!preview || table.lakeId) && (
        <SqlVersionField
          history={history}
          metadata={output?.lake?.snapshots}
          snapshots={table.lakeId ? (output?.lake?.versions ?? []) : undefined}
          revision={revision}
          latest={
            table.lakeId
              ? (output?.lake?.versions[0] ?? null)
              : output?.view
                ? null
                : current && (current.length || output?.emptySchema)
                  ? output?.revision
                  : undefined
          }
          onChange={setRevision}
        />
      )}
      {rows && (rows.length || emptySchema) ? (
        <QueryForm
          key={revision ?? 'latest'}
          name={table.name}
          rows={rows}
          revision={revision}
          preview={view ? 'view' : table.lakeId ? 'table' : preview ? 'file' : undefined}
          emptySchema={emptySchema}
          engine={emptySchema || preview ? 'duckdb' : engine}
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
  emptySchema,
  revision,
  preview,
  engine,
  setEngine,
  create,
}: {
  name: string
  rows: Record<string, unknown>[]
  emptySchema?: Output['emptySchema']
  revision?: number
  preview?: 'file' | 'view' | 'table'
  engine: SqlEngine
  setEngine: (engine: SqlEngine) => void
  create: QueryDialogProps['create']
}) {
  const columns = useMemo(() => columnsOf(rows, emptySchema), [rows, emptySchema])
  const measures = columns.filter((c) => c.kind === 'Nombre')
  const filters = columns.filter((c) => c.kind === 'Nombre' || c.kind === 'Texte')
  const [calculation, choose] = useState<Calculation>(
    preview === 'view' || preview === 'table' ? 'count' : 'rows',
  )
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
          <Summary leading>
            {preview && 'Aperçu de '}
            {rows.length.toLocaleString('fr-FR')} ligne{rows.length > 1 ? 's' : ''} et {columns.length}{' '}
            colonne{columns.length > 1 ? 's' : ''}
          </Summary>
          <dl>
            {columns.map((c) => (
              <div key={c.name}>
                <dt>{c.name}</dt>
                <dd>{c.kind}</dd>
              </div>
            ))}
          </dl>
        </details>
        {preview && (
          <p className={ui.muted}>
            Les types sont déduits de l’aperçu.{' '}
            {preview === 'view'
              ? 'Le calcul porte sur toutes les lignes de la vue.'
              : preview === 'table'
                ? 'Le calcul porte sur la table complète à la version choisie.'
                : 'Le calcul porte sur le fichier complet.'}
          </p>
        )}
        {emptySchema ? (
          <p className={ui.muted}>DuckDB conserve les colonnes de cette table vide.</p>
        ) : (
          <SqlEngineField engine={engine} onChange={setEngine} requireDuckDB={!!preview} />
        )}
        <div className="flex flex-wrap gap-3">
          <Select
            label="Résultat"
            className="flex-[1_1_132px]"
            value={calculation}
            onValueChange={(value) => {
              choose(value as Calculation)
              setGroup('')
            }}
            options={Object.entries(calculations).map(([key, title]) => ({
              value: key,
              label:
                key === 'rows' && engine === 'duckdb'
                  ? filter
                    ? 'Lignes filtrées'
                    : 'Toutes les lignes'
                  : key === 'median' && engine !== 'duckdb'
                    ? 'Médiane (DuckDB)'
                    : title,
              disabled:
                (!measures.length && !['rows', 'count'].includes(key)) ||
                (key === 'median' && engine !== 'duckdb'),
            }))}
          />
          {needsNumber && (
            <Select
              label="Colonne"
              className="flex-[1_1_132px]"
              value={measure}
              onValueChange={setMeasure}
              options={measures.map((c) => ({ value: c.name, label: c.name }))}
            />
          )}
        </div>
        {calculation !== 'rows' && (
          <Select
            label="Regrouper par"
            value={group}
            onValueChange={setGroup}
            options={[
              { value: '', label: 'Aucun regroupement' },
              ...columns.map((c) => ({ value: c.name, label: c.name })),
            ]}
          />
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
            <Select
              label="Filtrer sur"
              className="flex-[1_1_132px]"
              value={filter.column}
              onValueChange={(column) => setFilter({ column, comparison: '=', value: '' })}
              options={filters.map((c) => ({ value: c.name, label: c.name }))}
            />
            <Select
              label="Condition"
              className="flex-[0_0_75px]"
              value={filter.comparison}
              onValueChange={(comparison) => setFilter({ ...filter, comparison })}
              options={(numericFilter ? ['=', '<>', '>', '>=', '<', '<='] : ['=', '<>']).map((op) => ({
                value: op,
                label: op === '<>' ? '≠' : op,
              }))}
            />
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
        {engine === 'sqlite' && (calculation === 'rows' || group) && (
          <p className={ui.muted}>
            LIMIT 100 restreint aussi les calculs suivants aux 100 premières lignes.
          </p>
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
