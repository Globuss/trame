import { useMemo, useState } from 'react'
import { History } from 'lucide-react'
import { sqlTables } from '@trame/domain'
import { Button } from '@/components/ui/button'
import * as ui from '@/components/ui/notebook'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { asError } from '@/lib/session'
import { isQueryVersion } from '@/lib/sql-query'
import { rewriteTables } from '@/lib/sqlHistory'
import { Modal } from '../Panels'
import { SqlVersionField } from '../SqlVersionField'
import type { CellViewState } from './useCellView'

export function SqlSources({ view }: { view: CellViewState }) {
  const [open, setOpen] = useState(false)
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

// Seul le dialogue ouvert lit les métadonnées des versions de la source choisie.
function SourcePicker({ view, close }: { view: CellViewState; close: () => void }) {
  const { session, cell, results, doc } = view
  const { registry, sqlHistory } = session
  const [refs] = useState(() => {
    const linked = new Map(
      doc.cells
        .filter((c) => cell.dependsOn.includes(c.id) && !c.parquet && c.type !== 'parameter')
        .map((c) => [c.name, c.id]),
    )
    return sqlTables(cell.source).flatMap((t) => {
      const id = linked.get(t.name)
      return id ? [{ ...t, id }] : []
    })
  })
  const [index, choose] = useState(0)
  const [choices, setChoices] = useState(() => refs.map((r) => r.revision))
  const [error, setError] = useState('')
  const selected = refs[index]
  const current = selected && results[selected.id]
  const history = useMemo(
    () => (selected ? registry.history(selected.id) : []),
    [registry, registry.generation, selected],
  )
  const source = useMemo(
    () =>
      rewriteTables(cell.source, refs, (t, i) => {
        if (t.revision === choices[i]) return
        return '"' + t.name + '"' + (choices[i] ? ' VERSION AS OF ' + choices[i] : '')
      }),
    [cell, refs, choices],
  )
  const detached = sqlHistory.detached(cell)
  function apply() {
    try {
      if (session.snapshot().doc.cells.find((c) => c.id === cell.id)?.source !== cell.source)
        throw new Error('La requête a changé. Rouvrez ce panneau.')
      const missing = choices.findIndex(
        (v, i) => v !== undefined && !isQueryVersion(registry.get(refs[i].id, v)),
      )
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
        selected
          ? 'Choisissez les données à lire lors de la prochaine exécution. Le tableau d’origine reste inchangé.'
          : 'Utilisez @ après FROM ou JOIN pour lier un tableau. Seul l’aperçu d’un fichier Parquet est conservé dans l’historique.'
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
            <label className={ui.formField}>
              Table dans la requête
              <select
                value={index}
                onChange={(e) => {
                  choose(Number(e.target.value))
                  setError('')
                }}
              >
                {refs.map((t, i) => (
                  <option value={i} key={t.from}>
                    {i + 1}. {t.name}
                    {choices[i] ? ' (v' + choices[i] + ')' : ' (dernière)'}
                  </option>
                ))}
              </select>
            </label>
          )}
          <SqlVersionField
            label={'Version de ' + selected.name}
            history={history}
            revision={choices[index]}
            latest={current?.error || current?.stale ? null : (current?.revision ?? null)}
            onChange={(revision) => {
              setChoices((list) => list.with(index, revision))
              setError('')
            }}
          />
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
