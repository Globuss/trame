import { useId, useState } from 'react'
import { ChevronRight, Database, RefreshCw, Trash2 } from 'lucide-react'
import { linkedFormat } from '@trame/domain'
import { MAX_LAKE_FILE } from '@trame/execution-contract'
import { Button } from '@/components/ui/button'
import { Disclosure } from '@/components/ui/disclosure'
import * as ui from '@/components/ui/notebook'
import { lake } from '@/lake/storage'
import type { CellViewState } from '../cell/useCellView'
import { LakeExplorer } from './LakeExplorer'
import { useBindingGeneration, useLake, type LakeState } from './useLake'

type LakeSource = Pick<CellViewState, 'cell' | 'session' | 'reading' | 'editing' | 'running'> & {
  actions: Pick<CellViewState['actions'], 'copyRows'>
}

export function LakeTable({ view }: { view: LakeSource }) {
  const { session, cell, reading, editing } = view
  const binding = session.localNotebookId + '/' + cell.id
  const active = !reading && !editing && !!linkedFormat(cell)
  const generation = useBindingGeneration(binding, active)
  if (!active) return null
  if (!session.hasFile(cell.id) && !lake.has(binding)) return null
  return <LakePanel key={binding + '/' + generation} binding={binding} view={view} />
}

function LakePanel({ binding, view }: { binding: string; view: LakeSource }) {
  const state = useLake(binding)
  const { bound, busy, current, enabled, error, open } = state
  const id = useId()
  if (!bound && !enabled.data) return null
  const file = view.session.linkedFile(view.cell.id)
  const format = linkedFormat(view.cell)
  if (!bound && (!file || !format)) return null
  return (
    <div className="@container border-t text-ui print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          className={ui.visualizeBtn + ' group/lake'}
          aria-expanded={open}
          aria-controls={id}
          disabled={busy || enabled.isPending}
          onClick={state.toggle}
        >
          <Database />
          {open ? 'Replier' : bound ? 'Ouvrir la copie' : 'Conserver une copie'}
          <ChevronRight className="group-aria-expanded/lake:rotate-90 motion-safe:transition-transform motion-safe:duration-150" />
        </Button>
        <span role="status" className="text-xs text-subtle">
          {busy
            ? 'Traitement de la table en cours…'
            : bound
              ? 'Historique de la copie sur le serveur local'
              : 'Retrouver les données et leurs versions après fermeture'}
        </span>
      </div>
      <Disclosure open={open} id={id}>
        <div className="min-w-0 space-y-3 pb-3" aria-busy={busy}>
          {error && (
            <p role="alert" className="px-4 text-destructive">
              {error.message}
            </p>
          )}
          {!enabled.data ? (
            <div className="space-y-2 px-4">
              <p className={ui.muted}>
                Pour retrouver cette copie, démarrez le serveur local avec{' '}
                <code>npm run trame -- --lake</code>.
              </p>
              <Button
                size="sm"
                variant="outline"
                disabled={enabled.isFetching}
                onClick={() => void enabled.refetch()}
              >
                Réessayer
              </Button>
            </div>
          ) : !bound && file && format ? (
            <div className="space-y-2 px-4">
              <p className={ui.muted}>
                Le serveur local garde une copie du fichier complet et ses versions jusqu’à leur
                suppression. Les cellules SQL continuent de lire le fichier original. Enregistrez le
                carnet dans ce navigateur pour retrouver la copie.
              </p>
              {file.size > MAX_LAKE_FILE ? (
                <p className="text-warning">La copie est limitée à 512 Mio par fichier.</p>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => state.create(file, format)}>
                  Créer la copie locale
                </Button>
              )}
            </div>
          ) : current ? (
            <LakeExplorer
              state={state}
              snapshot={current}
              name={view.cell.name}
              copy={view.running ? undefined : view.actions.copyRows}
            />
          ) : !busy ? (
            <Button className="mx-4" size="sm" variant="outline" onClick={() => state.read()}>
              <RefreshCw /> Charger la dernière version
            </Button>
          ) : null}
          {bound && enabled.data && <RemoveCopy state={state} />}
        </div>
      </Disclosure>
    </div>
  )
}

function RemoveCopy({ state }: { state: LakeState }) {
  const [confirm, ask] = useState(false)
  return (
    <div className="flex flex-wrap items-center gap-2 px-4">
      {confirm ? (
        <>
          <p className="w-full text-xs text-subtle">
            Toutes les reprises locales de ce carnet perdront l’accès à cette table et à son historique.
            Le fichier et les lignes copiées dans le carnet resteront intacts.
          </p>
          <Button size="sm" variant="outline" disabled={state.busy} onClick={() => ask(false)}>
            Annuler
          </Button>
          <Button size="sm" variant="destructive" disabled={state.busy} onClick={state.remove}>
            Supprimer toutes les versions
          </Button>
        </>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          disabled={state.busy}
          className="text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => ask(true)}
        >
          <Trash2 /> Supprimer la copie
        </Button>
      )}
    </div>
  )
}
