import { useState } from 'react'
import { Columns2, Copy, RefreshCw, Replace } from 'lucide-react'
import { toast } from 'sonner'
import type { LakeResult } from '@trame/execution-contract'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import * as ui from '@/components/ui/notebook'
import { Select } from '@/components/ui/select'
import { tableNumber } from '@/lib/numbers'
import { DataTable } from '../table/DataTable'
import { snapshotLabel } from '@/lake/snapshotLabels'
import type { LakeState } from './useLake'
import type { Comparison } from '@/lake/compareVersions'

type Controls = Pick<LakeState, 'busy' | 'error' | 'read' | 'replace' | 'activateTable' | 'compare'>

type Props = {
  state: Controls
  snapshot: NonNullable<LakeState['current']>
  active: boolean
  name: string
  copy: (name: string, rows: LakeResult['rows']) => void
}

export function LakeExplorer({ state, snapshot, active, name, copy }: Props) {
  const { table, comparison } = snapshot
  const { version, versions, rows, total, changed } = table
  const latest = version === versions[0]
  const previous = versions[versions.indexOf(version) + 1]
  const [editingVersion, edit] = useState<number>()
  const canEdit = latest && versions.length < 100
  const editing = canEdit && editingVersion === version
  const reference = name + '@v' + version
  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference)
      toast.success('Référence SQL copiée.')
    } catch {
      toast.error('Sélectionnez la référence SQL pour la copier.')
    }
  }
  return (
    <>
      {!active && (
        <div className="flex flex-wrap items-center gap-2 px-4">
          <Button size="sm" onClick={state.activateTable} disabled={state.busy}>
            Utiliser dans le carnet
          </Button>
          <p className={ui.muted}>
            Les cellules SQL liront la dernière version de cette table à la place du fichier lié.
          </p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 px-4">
        <Select
          label="Version à consulter"
          hideLabel
          value={String(version)}
          options={versions.map((v, index) => ({
            value: String(v),
            label: snapshotLabel(v, table.snapshots, index === 0),
          }))}
          onValueChange={(value) => {
            edit(undefined)
            state.read(Number(value))
          }}
          disabled={state.busy}
        />
        <span className="text-xs text-subtle tabular-nums">
          {tableNumber(total)} ligne{total > 1 ? 's' : ''} au total
        </span>
        {previous && (
          <Button
            size="sm"
            variant="outline"
            disabled={state.busy}
            aria-expanded={!!comparison}
            onClick={state.compare}
          >
            <Columns2 /> {comparison ? 'Masquer la comparaison' : 'Comparer à la v' + previous}
          </Button>
        )}
        {canEdit && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={editing}
            disabled={state.busy}
            onClick={() => edit(editing ? undefined : version)}
          >
            <Replace /> {editing ? 'Annuler' : 'Remplacer une valeur'}
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={state.busy} onClick={() => state.read()}>
          <RefreshCw /> Actualiser
        </Button>
      </div>
      <div className="space-y-2 px-4">
        {active && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-subtle">
            Pour figer cette version dans une cellule SQL, utilisez
            <code className="select-all wrap-anywhere text-heading">{reference}</code>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="Copier la référence SQL"
              onClick={copyReference}
            >
              <Copy />
            </Button>
          </div>
        )}
        {!canEdit && (
          <p className="text-xs text-subtle">
            {latest ? 'La limite de 100 versions est atteinte.' : 'Cette version est en lecture seule.'}
          </p>
        )}
        {changed !== undefined && !comparison && (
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
        <Disclosure open={!!comparison}>
          {comparison && <ChangeSummary detail={comparison} version={version} />}
        </Disclosure>
        <Disclosure open={editing}>
          <ReplaceForm key={version} table={table} state={state} />
        </Disclosure>
      </div>
      {(!latest || !active) && (
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2 px-4 text-xs text-subtle">
            Aperçu de la version {version}
            {rows.length > 0 && rows.length === total && !state.error && (
              <Button
                size="xs"
                variant="ghost"
                disabled={state.busy}
                onClick={() => copy(name + '_v' + version, rows)}
              >
                <Copy /> Copier dans une cellule indépendante
              </Button>
            )}
          </div>
          <DataTable
            key={version}
            rows={rows}
            name={name + '_v' + version + '_apercu'}
            preview="DuckLake"
          />
        </div>
      )}
    </>
  )
}

function ChangeSummary({ detail, version }: { detail: Comparison; version: number }) {
  return (
    <div role="status" className="space-y-2 rounded-lg border bg-paper px-3 py-2.5">
      <p className="font-medium text-heading">
        {tableNumber(detail.count)} {detail.count > 1 ? 'lignes modifiées' : 'ligne modifiée'} dans{' '}
        <code className="wrap-anywhere">{detail.column}</code>
      </p>
      {detail.count > 1 && <p className={ui.muted}>Exemple sur une ligne modifiée</p>}
      <dl className="grid gap-3 @min-[400px]:grid-cols-2 [&_dt]:text-xs [&_dt]:text-subtle [&_dd]:wrap-anywhere [&_dd]:whitespace-pre-wrap">
        <div>
          <dt>Avant (v{detail.previous})</dt>
          <dd>{detail.before}</dd>
        </div>
        <div>
          <dt>Après (v{version})</dt>
          <dd>{detail.after}</dd>
        </div>
      </dl>
    </div>
  )
}

function ReplaceForm({ table, state }: { table: LakeResult; state: Controls }) {
  const [column, select] = useState(table.columns[0])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [missing, setMissing] = useState(false)
  const disabled = state.busy || (missing ? !to.length : from === to) || !column || column.length > 256
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled) state.replace({ column, from: missing ? null : from, to })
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
        <div className="space-y-2">
          <label className={ui.formField}>
            Valeur exacte
            <input
              name="from"
              autoComplete="off"
              maxLength={1024}
              disabled={state.busy || missing}
              value={missing ? '' : from}
              onChange={(event) => setFrom(event.target.value)}
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-heading">
            <input
              type="checkbox"
              name="missing"
              checked={missing}
              disabled={state.busy}
              className="size-4 shrink-0 accent-primary"
              onChange={(event) => setMissing(event.target.checked)}
            />
            Valeurs manquantes (NULL)
          </label>
        </div>
        <label className={ui.formField}>
          Nouvelle valeur
          <input
            name="to"
            autoComplete="off"
            maxLength={1024}
            disabled={state.busy}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>
      <p className="text-xs text-subtle">
        {missing
          ? 'Seules les valeurs NULL seront remplacées. Les textes vides resteront inchangés.'
          : from === ''
            ? 'La valeur vide cible le texte vide. Pour une donnée absente, cochez « Valeurs manquantes ».'
            : 'Toutes les lignes qui correspondent seront modifiées.'}{' '}
        La version {table.version} restera consultable.
      </p>
      <Button size="sm" type="submit" disabled={disabled}>
        Créer une version
      </Button>
    </form>
  )
}
