import { useId, useState } from 'react'
import { ChevronRight, Columns3 } from 'lucide-react'
import { typeLabels } from './labels'
import { logicalColumns, type Revision } from '@trame/domain'
import type { TableSchema } from '@trame/execution-contract'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'

const french = new Intl.NumberFormat('fr-FR')
function lines(count: number) {
  return french.format(count) + (count > 1 ? ' lignes' : ' ligne')
}
function volume(bytes: number) {
  if (bytes < 1024) return french.format(bytes) + ' octets'
  const mib = bytes >= 1024 ** 2
  return (
    (bytes / (mib ? 1024 ** 2 : 1024)).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) +
    (mib ? ' Mio' : ' Kio')
  )
}

function origin(schema: TableSchema, observedRows?: number) {
  if (schema.format === 'arrow') return 'Types Arrow'
  if (schema.format === 'duckdb') return 'Types DuckDB'
  return observedRows
    ? 'Types observés sur ' + lines(observedRows)
    : 'Types repris avant la modification'
}

// Comparer uniquement des descriptions de même nature et complètes.
// Deux échantillons JSON différents ne prouvent aucun changement de type.
export function schemaChanges(current: TableSchema, previous?: TableSchema) {
  if (
    !previous ||
    previous.format !== current.format ||
    current.format === 'json' ||
    current.truncated ||
    previous.truncated
  )
    return []
  const before = new Map(previous.columns.map(({ name, type }) => [name, type]))
  const changes: { name: string; label: string }[] = []
  for (const { name, type } of current.columns) {
    const from = before.get(name)
    if (!from) changes.push({ name, label: 'Colonne ajoutée' })
    else if (from !== type) changes.push({ name, label: 'De ' + from + ' à ' + type })
    before.delete(name)
  }
  for (const name of before.keys()) changes.push({ name, label: 'Colonne retirée' })
  return changes
}

function ColumnList({ schema }: { schema: TableSchema }) {
  return (
    <dl className="divide-y">
      {logicalColumns(schema).map(({ name, nativeType, kind, nullable }) => (
        <div className="flex items-baseline justify-between gap-3 py-1.5" key={name}>
          <dt className="min-w-0 wrap-anywhere font-mono">{name}</dt>
          <dd className="max-w-1/2 text-right wrap-anywhere">
            {typeLabels[kind]}
            <code className="ml-1.5 text-subtle">{nativeType}</code>
            {nullable !== 'unknown' && (
              <span className="sr-only">
                {nullable
                  ? ' Valeurs nulles permises dans le résultat.'
                  : ' Valeurs nulles exclues du résultat.'}
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Columns({
  schema,
  observedRows,
  previous,
  initiallyOpen = false,
}: {
  schema: TableSchema
  observedRows?: number
  previous?: Revision
  initiallyOpen?: boolean
}) {
  const [open, setOpen] = useState(initiallyOpen)
  const id = useId()
  const count = schema.columns.length
  const changes = schemaChanges(
    schema,
    previous?.resource.kind === 'table' ? previous.resource.schema : undefined,
  )
  return (
    <>
      <Button
        type="button"
        className="w-full justify-start gap-2 px-1 text-xs"
        variant="ghost"
        size="sm"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Columns3 aria-hidden="true" className="text-subtle" />
        {schema.truncated ? 'Schéma partiel' : count + (count > 1 ? ' colonnes' : ' colonne')}
        {!!changes.length && (
          <span className="text-primary">
            {changes.length > 1 ? changes.length + ' changements' : '1 changement'}
          </span>
        )}
        <ChevronRight
          className="ml-auto text-subtle motion-safe:transition-transform motion-safe:duration-200 data-open:rotate-90"
          data-open={open ? '' : undefined}
          aria-hidden="true"
        />
      </Button>
      <Disclosure id={id} open={open}>
        <div className="pb-2 pt-1 text-xs">
          {!!changes.length && (
            <div className="mb-2 rounded-md bg-paper px-2 py-2 leading-relaxed">
              <p className="mb-1 font-medium">Depuis le résultat n° {previous?.revision}</p>
              {changes.map(({ name, label }) => (
                <p key={name}>
                  <code>{name}</code> <span className="text-subtle">{label}</span>
                </p>
              ))}
            </div>
          )}
          <p className="mb-1 text-subtle">{origin(schema, observedRows)}</p>
          <ColumnList schema={schema} />
          {schema.truncated && (
            <p className="mt-1 text-muted-foreground">
              Certaines colonnes ne figurent pas dans le registre. Les données restent inchangées.
            </p>
          )}
        </div>
      </Disclosure>
    </>
  )
}

export function ResourceDetails({ version, previous }: { version: Revision; previous?: Revision }) {
  const { resource } = version
  if (resource.kind !== 'table' || !resource.schema) return null
  return (
    <section aria-label="Schéma de la table" className="my-3 border-y py-1">
      {resource.storage === 'ducklake' && resource.rows !== undefined && (
        <p className="py-1 text-xs text-subtle">{lines(resource.rows)} dans la table DuckLake</p>
      )}
      <Columns
        schema={resource.schema}
        observedRows={resource.observedRows}
        previous={previous}
        initiallyOpen={resource.rows === 0 || resource.previewRows === 0}
      />
    </section>
  )
}

export function TransferDetails({ transfer }: { transfer: NonNullable<Revision['transfer']> }) {
  return (
    <section
      aria-label="Entrée Parquet de Python"
      className="mb-2 ml-3 border-l-2 border-primary/30 pl-3 text-xs leading-relaxed"
    >
      <p className="font-medium tabular-nums">
        {lines(transfer.rows)} {transfer.rows > 1 ? 'transmises' : 'transmise'} à Python
      </p>
      <p className="text-subtle">
        Vue <code>{transfer.name}</code>, résultat n° {transfer.revision}.
        {transfer.lake && <> DuckLake a ouvert la version {transfer.lake.version}.</>} Fichier Parquet de{' '}
        <span title={french.format(transfer.bytes) + ' octets'}>{volume(transfer.bytes)}</span>.
      </p>
      <Columns schema={transfer.schema} />
    </section>
  )
}
