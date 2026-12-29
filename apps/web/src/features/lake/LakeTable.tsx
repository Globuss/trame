import { useId, useState } from 'react'
import { ChevronRight, Database, FileInput, History, RefreshCw, Trash2 } from 'lucide-react'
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
  if (!cell.lakeId && !session.hasFile(cell.id) && !lake.has(binding)) return null
  return <LakePanel key={binding + '/' + generation} binding={binding} view={view} />
}

function LakePanel({ binding, view }: { binding: string; view: LakeSource }) {
  const { session, cell, running } = view
  const state = useLake(binding, session, cell, running)
  const { bound, busy, pending, current, enabled, error, open } = state
  const id = useId()
  const active = !!cell.lakeId
  const file = session.linkedFile(cell.id)
  const format = linkedFormat(cell)
  if (!active && !bound && (!enabled.data || !file || !format)) return null
  const missing = active && !bound
  const directPython =
    open &&
    !active &&
    session.snapshot().doc.cells.some((c) => c.type === 'python' && c.dependsOn.includes(cell.id))
  return (
    <div className="@container border-t text-ui print:hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
        <Button
          size="sm"
          variant="ghost"
          className={ui.visualizeBtn + ' group/lake'}
          aria-expanded={open}
          aria-controls={id}
          disabled={busy || (!active && enabled.isPending)}
          onClick={state.toggle}
        >
          {active ? <History /> : <Database />}
          {active
            ? 'Historique des données'
            : bound
              ? 'Ouvrir la copie'
              : 'Activer l’historique des données'}
          <ChevronRight className="group-aria-expanded/lake:rotate-90 motion-safe:transition-transform motion-safe:duration-150" />
        </Button>
        <span role="status" className={missing ? 'text-xs text-warning' : 'text-xs text-subtle'}>
          {pending
            ? 'Traitement de la table en cours…'
            : missing
              ? 'Table absente de ce navigateur'
              : active
                ? 'Table sur le serveur local'
                : bound
                  ? 'Copie disponible sur le serveur local'
                  : 'Conserver la table sur le serveur local après fermeture'}
        </span>
      </div>
      <Disclosure open={open} id={id}>
        <div className="min-w-0 space-y-3 pb-3" aria-busy={pending}>
          {error && (
            <p role="alert" className="px-4 text-destructive">
              {error.message}
            </p>
          )}
          {directPython && enabled.data && (
            <p className="px-4 text-xs text-warning">
              Une cellule Python lit directement ce fichier. Avant d’utiliser la copie versionnée, créez
              une vue SQL DuckDB sur <code>{cell.name}</code> et liez cette vue à Python avec @.
            </p>
          )}
          {missing ? (
            <p className={ui.muted + ' px-4'}>
              Ouvrez la sauvegarde locale d’origine dans le même navigateur ou revenez au fichier lié.
            </p>
          ) : !enabled.data ? (
            <div className="space-y-2 px-4">
              <p className={ui.muted}>
                Pour retrouver cette table, démarrez le serveur local avec{' '}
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
                Le serveur local conserve le fichier complet et ses versions jusqu’à leur suppression.
                Les requêtes SQL utiliseront cette copie. Sauvegardez le carnet ici pour la retrouver.
              </p>
              {file.size > MAX_LAKE_FILE ? (
                <p className="text-warning">La table est limitée à 512 Mio par fichier.</p>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => state.create(file, format)}>
                  Créer et utiliser la copie
                </Button>
              )}
            </div>
          ) : current ? (
            <LakeExplorer
              state={state}
              snapshot={current}
              active={active}
              name={cell.name}
              copy={view.actions.copyRows}
            />
          ) : !busy ? (
            <Button className="mx-4" size="sm" variant="outline" onClick={() => state.read()}>
              <RefreshCw /> Charger la dernière version
            </Button>
          ) : null}
          {(active || (bound && enabled.data)) && <TableActions state={state} active={active} />}
        </div>
      </Disclosure>
    </div>
  )
}

function TableActions({ state, active }: { state: LakeState; active: boolean }) {
  const [confirm, ask] = useState(false)
  const canRemove = state.bound && state.enabled.data
  return (
    <div className="flex flex-wrap items-center gap-2 px-2">
      {confirm && canRemove ? (
        <>
          <p className="w-full px-2 text-xs text-subtle">
            Toutes les sauvegardes locales de ce carnet perdront l’accès à cette table et à son
            historique. Le fichier d’origine restera intact.
          </p>
          <Button size="sm" variant="outline" disabled={state.busy} onClick={() => ask(false)}>
            Annuler
          </Button>
          <Button size="sm" variant="destructive" disabled={state.busy} onClick={state.remove}>
            Supprimer toutes les versions
          </Button>
        </>
      ) : (
        <>
          {active && (
            <Button size="sm" variant="ghost" disabled={state.busy} onClick={state.restoreFile}>
              <FileInput /> Revenir au fichier lié
            </Button>
          )}
          {canRemove && (
            <Button
              size="sm"
              variant="ghost"
              disabled={state.busy}
              className="text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => ask(true)}
            >
              <Trash2 /> Supprimer la table du serveur
            </Button>
          )}
        </>
      )}
    </div>
  )
}
