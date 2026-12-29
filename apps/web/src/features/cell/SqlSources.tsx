import { useMemo, useState } from 'react'
import { History } from 'lucide-react'
import { sqlMutationTarget, sqlTables, type Cell } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import * as ui from '@/components/ui/notebook'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { asError, type Output } from '@/lib/session'
import { isQueryVersion, isSqlPreview } from '@/lib/sql-query'
import { rewriteTables, versionedSources } from '@/lib/sqlHistory'
import { Modal } from '../Panels'
import { SqlVersionField } from '../SqlVersionField'
import type { CellViewState } from './useCellView'

export function SqlSources({ view }: { view: CellViewState }) {
  const [open, setOpen] = useState(false)
  if (
    !view.cell.dependsOn.some((id) => {
      const source = view.links.byId.get(id)
      return source && hasVersions(source, view.results[id], view.cell)
    })
  )
    return null
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 gap-1.5 px-2 text-xs text-primary [&_svg]:size-3.5"
        aria-label="Versions des sources"
        aria-haspopup="dialog"
        disabled={!!view.running}
        onClick={() => setOpen(true)}
      >
        <History /> Versions<span className="@max-[545px]:hidden">des sources</span>
      </Button>
      {open && <SourcePicker view={view} close={() => setOpen(false)} />}
    </>
  )
}

function hasVersions(cell: Cell, output: Output | undefined, reader: Cell) {
  // La saisie d’une ancienne référence doit permettre de la retirer même si
  // le résultat le plus récent est devenu une vue automatique.
  return (
    cell.type !== 'parameter' &&
    (cell.lakeId || !isSqlPreview(cell)) &&
    (!output?.view ||
      versionedSources(reader).some((t) => t.name === cell.name && t.revision !== undefined))
  )
}

export function versionedInputs(
  cell: Cell,
  cells: readonly Cell[],
  results: Record<string, Output> = {},
) {
  const target = sqlMutationTarget(cell.source)
  const linked = new Map(
    cells
      .filter((c) => cell.dependsOn.includes(c.id) && hasVersions(c, results[c.id], cell))
      .map((c) => [c.name, c.id]),
  )
  const refs = sqlTables(cell.source).flatMap((t) => {
    // DELETE FROM nomme la cible. Une sous-requête peut relire la même table à une autre version.
    if (t.from === target?.from) return []
    const id = linked.get(t.name)
    return id && (!results[id]?.view || t.revision !== undefined) ? [{ ...t, id }] : []
  })
  return { refs, target }
}

// Seul le dialogue ouvert lit les métadonnées des versions de la source choisie.
function SourcePicker({ view, close }: { view: CellViewState; close: () => void }) {
  const { session, cell, results, doc } = view
  const { registry, sqlHistory } = session
  const [{ refs, target }] = useState(() => versionedInputs(cell, doc.cells, results))
  const [index, choose] = useState(0)
  const [choices, setChoices] = useState(() => refs.map((r) => r.revision))
  const [error, setError] = useState('')
  const selected = refs[index]
  const current = selected && results[selected.id]
  const tableId = selected && view.links.byId.get(selected.id)?.lakeId
  const snapshots = tableId ? sqlHistory.snapshots(tableId) : undefined
  const history = useMemo(
    () => (selected ? registry.history(selected.id) : []),
    [registry, registry.generation, selected],
  )
  const source = useMemo(
    () =>
      rewriteTables(cell.source, refs, (t, i) => {
        if (t.revision === choices[i]) return
        if (view.links.byId.get(refs[i].id)?.lakeId)
          return '"' + t.name + '"' + (choices[i] ? '@v' + choices[i] : '')
        return '"' + t.name + '"' + (choices[i] ? ' VERSION AS OF ' + choices[i] : '')
      }),
    [cell, refs, choices, view.links.byId],
  )
  const detached = sqlHistory.detached(cell)
  function apply() {
    try {
      if (session.snapshot().doc.cells.find((c) => c.id === cell.id)?.source !== cell.source)
        throw new Error('La requête a changé. Rouvrez ce panneau.')
      const missing = choices.findIndex((v, i) => {
        if (v === undefined) return false
        const identity = view.links.byId.get(refs[i].id)?.lakeId
        return identity
          ? !sqlHistory.snapshots(identity).includes(v)
          : !isQueryVersion(registry.get(refs[i].id, v))
      })
      if (missing >= 0) {
        choose(missing)
        throw new Error('Choisissez une version disponible pour « ' + refs[missing].name + ' ».')
      }
      if (source !== cell.source || detached) {
        session.dispatch({ type: 'update', id: cell.id, patch: { source } })
        sqlHistory.reconnect({ ...cell, source })
      }
      close()
    } catch (e) {
      setError(asError(e))
    }
  }
  return (
    <Modal
      title="Versions des sources"
      close={close}
      body={
        target
          ? 'Les versions historiques sont en lecture seule. Avec DuckDB, chaque écriture réussie crée une version de « ' +
            target.name +
            ' » à partir de la dernière.' +
            (selected ? ' Vous pouvez choisir les versions des tables lues par la requête.' : '')
          : selected
            ? 'Choisissez les données à lire lors de la prochaine exécution. Le tableau d’origine reste inchangé.'
            : 'Utilisez @ après FROM ou JOIN pour lier un tableau. Pour une vue ou un fichier lié, seul l’aperçu est conservé. Pour choisir une version, utilisez le résultat d’une requête SQL.'
      }
    >
      {selected && (
        <>
          {detached && (
            <p className="text-sm text-warning">
              L’historique d’origine est absent. En appliquant ce choix, vous relierez la requête aux
              données de cette session.
            </p>
          )}
          {refs.length > 1 && (
            <Select
              label="Table dans la requête"
              value={String(index)}
              onValueChange={(value) => {
                choose(Number(value))
                setError('')
              }}
              options={refs.map((t, i) => ({
                value: String(i),
                label: i + 1 + '. ' + t.name + (choices[i] ? ' (v' + choices[i] + ')' : ' (dernière)'),
              }))}
            />
          )}
          <SqlVersionField
            label={'Version de ' + selected.name}
            history={history}
            snapshots={snapshots}
            revision={choices[index]}
            latest={
              snapshots
                ? (snapshots[0] ?? null)
                : current?.error || current?.stale || current?.view
                  ? null
                  : (current?.revision ?? null)
            }
            onChange={(revision) => {
              setChoices((list) => list.with(index, revision))
              setError('')
            }}
          />
          {snapshots && !snapshots.length && (
            <p className="text-sm text-subtle">
              Exécutez la table ou ouvrez son historique pour retrouver les versions disponibles.
            </p>
          )}
          <pre className={ui.queryPreview} aria-label="Requête SQL">
            {source}
          </pre>
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <DialogFooter className={ui.queryFooter}>
        <DialogClose asChild>
          <Button variant="outline">{selected ? 'Annuler' : 'Fermer'}</Button>
        </DialogClose>
        {selected && (
          <Button onClick={apply}>{detached ? 'Relier à cette session' : 'Appliquer'}</Button>
        )}
      </DialogFooter>
    </Modal>
  )
}
