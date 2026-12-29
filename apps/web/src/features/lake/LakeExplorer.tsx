import { useState } from 'react'
import { Copy, Play, RefreshCw, Replace } from 'lucide-react'
import type { LakeResult } from '@trame/execution-contract'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import * as ui from '@/components/ui/notebook'
import { Select } from '@/components/ui/select'
import { tableNumber } from '@/lib/numbers'
import { DataTable } from '../table/DataTable'
import type { LakeState } from './useLake'

type Controls = Pick<LakeState, 'busy' | 'error' | 'read' | 'replace'>

type Props = {
  state: Controls
  snapshot: NonNullable<LakeState['current']>
  name: string
  copy?: (name: string, rows: LakeResult['rows']) => void
}

export function LakeExplorer({ state, snapshot, name, copy }: Props) {
  const { table, query } = snapshot
  const { version, versions, rows, total, changed } = table
  const latest = version === versions[0]
  const [editingVersion, edit] = useState<number>()
  const canEdit = latest && versions.length < 100
  const editing = canEdit && editingVersion === version
  const disabled = state.busy
  const label = name + '_v' + version
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-4">
        <Select
          label="Version de la copie"
          hideLabel
          value={String(version)}
          options={versions.map((v, index) => ({
            value: String(v),
            label: 'Version ' + v + (index === 0 ? ' (dernière)' : ''),
          }))}
          onValueChange={(value) => {
            edit(undefined)
            state.read(Number(value), query)
          }}
          disabled={disabled}
        />
        <span className="text-xs text-subtle tabular-nums">
          {tableNumber(total)} ligne{total > 1 ? 's' : ''} au total
        </span>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => state.read()}>
          <RefreshCw /> Dernier aperçu
        </Button>
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={editing}
            disabled={disabled}
            onClick={() => edit(editing ? undefined : version)}
          >
            <Replace /> {editing ? 'Annuler' : 'Remplacer une valeur'}
          </Button>
        )}
      </div>
      <div className="space-y-2 px-4">
        <p className="text-xs text-subtle">
          Les sauvegardes locales de ce carnet partagent la copie. Les cellules SQL liées au fichier
          continuent d’interroger l’original.
        </p>
        {!canEdit && (
          <p className="text-xs text-subtle">
            {latest ? 'La limite de 100 versions est atteinte.' : 'Cette version est en lecture seule.'}
          </p>
        )}
        {changed !== undefined && (
          <p role="status" className="text-ui text-primary">
            {changed === 0
              ? 'Aucune ligne modifiée.'
              : tableNumber(changed) +
                (changed > 1 ? ' lignes modifiées' : ' ligne modifiée') +
                ' dans la version ' +
                version +
                '.'}
          </p>
        )}
        <Disclosure open={editing}>
          <ReplaceForm key={version} table={table} state={state} />
        </Disclosure>
        <Disclosure open={!editing}>
          <QueryForm version={version} state={state} initial={query} />
        </Disclosure>
      </div>
      <div className="min-w-0">
        <p className="mb-2 px-4 text-xs text-subtle">
          {query ? 'Dernier résultat SQL' : 'Aperçu de la copie'} en version {version}
        </p>
        <DataTable
          key={version + (query ? '-sql' : '-preview')}
          rows={rows}
          name={query ? label : label + '_apercu'}
          preview={query ? undefined : 'DuckLake'}
        />
      </div>
      {query && !editing && rows.length > 0 && copy && !state.error && (
        <div className="flex flex-wrap items-center gap-2 px-4">
          <Button size="sm" variant="outline" disabled={disabled} onClick={() => copy(label, rows)}>
            <Copy /> Copier dans le carnet
          </Button>
          <span className="text-xs text-subtle">
            Ces lignes seront enregistrées dans une cellule indépendante.
          </span>
        </div>
      )}
    </>
  )
}

function QueryForm({ version, state, initial }: { version: number; state: Controls; initial?: string }) {
  const [sql, setSql] = useState(initial ?? 'SELECT count(*) AS total FROM donnees')
  const query = sql.trim()
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (query && !state.busy) state.read(version, query)
      }}
    >
      <label className={ui.formField}>
        Interroger la copie en SQL
        <textarea
          className="mt-1.5 block min-h-17 w-full resize-y rounded-md border border-input bg-editor p-2.5 font-mono text-ui font-normal text-heading"
          spellCheck={false}
          maxLength={16384}
          disabled={state.busy}
          value={sql}
          onChange={(event) => setSql(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="submit" disabled={!query || state.busy}>
          <Play /> Exécuter
        </Button>
        <span className="text-xs text-subtle">
          Une requête SELECT sur <code>donnees</code>, jusqu’à 1 000 lignes.
        </span>
      </div>
    </form>
  )
}

function ReplaceForm({ table, state }: { table: LakeResult; state: Controls }) {
  const [column, select] = useState(table.columns[0])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const disabled = state.busy || from === to || !column || column.length > 256
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled) state.replace({ column, from, to })
      }}
    >
      <div className="grid gap-3 @min-[545px]:grid-cols-3">
        <Select
          label="Colonne"
          value={column}
          disabled={state.busy}
          onValueChange={select}
          options={table.columns.map((name) => ({
            value: name,
            label: name,
            disabled: name.length > 256,
          }))}
        />
        <label className={ui.formField}>
          Valeur exacte
          <input
            maxLength={1024}
            disabled={state.busy}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label className={ui.formField}>
          Nouvelle valeur
          <input
            maxLength={1024}
            disabled={state.busy}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-subtle">
        Toutes les lignes de la copie qui correspondent seront modifiées. La version {table.version}{' '}
        restera consultable.
      </p>
      <Button size="sm" type="submit" disabled={disabled}>
        Créer une version
      </Button>
    </form>
  )
}
