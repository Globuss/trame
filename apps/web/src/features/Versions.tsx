import * as ui from '@/components/ui/notebook'
import { useEffect, useMemo, useState } from 'react'
import { Copy, Cpu, History, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import type { Drafts } from '@/lib/drafts'
import {
  compareVersions,
  deleteVersion,
  listVersions,
  readVersion,
  saveVersion,
  type DraftInfo,
  type LocalVersion,
} from '@/lib/versions'
import { Modal } from './Panels'
import { DraftPanel } from './Drafts'
import { PanelFrame } from './PanelFrame'

export { DraftStatus, useDrafts } from './Drafts'

const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'medium' })
const unavailable = 'Stockage local indisponible. Exportez votre carnet en fichier Trame.'

function Environments() {
  return (
    <details className="border-y py-2">
      <Summary>
        <span className="flex items-center gap-2">
          <Cpu size={16} /> Environnements de calcul
        </span>
      </Summary>
      <div className="mt-3 space-y-3 text-muted-foreground">
        <p>
          Dans le navigateur, chaque cellule repart par défaut de zéro avec les entrées choisies. Le mode
          interactif conserve un état en mémoire par langage. La sauvegarde exclut cet état.
        </p>
        <dl className="space-y-2 [&_dt]:font-medium [&_dt]:text-foreground">
          <div>
            <dt>Python 3.14.2 avec Pyodide 314.0.8</dt>
            <dd>Bibliothèque standard, NumPy et pandas locaux à la demande.</dd>
          </div>
          <div>
            <dt>SQLite 3.54.1 avec sql.js 1.17.0</dt>
            <dd>Tables en mémoire. La dernière sélection fournit le résultat.</dd>
          </div>
          <div>
            <dt>DuckDB 1.5.4 en WebAssembly</dt>
            <dd>
              Chaque requête repart de zéro. Après restauration, reliez les fichiers externes pour
              relancer les calculs.
            </dd>
          </div>
          <div>
            <dt>JavaScript avec QuickJS Emscripten 0.32.0</dt>
            <dd>Scripts synchrones, sans accès au navigateur ni à Node.js. Tas limité à 64 Mio.</dd>
          </div>
          <div>
            <dt>TypeScript 5.9.3</dt>
            <dd>Conversion en JavaScript sans vérification des types, puis exécution par QuickJS.</dd>
          </div>
        </dl>
        <p>
          Par cellule, 30 secondes chargement compris, 8 Mio d’entrées JSON, 2 Mio de résultat et 64 Kio
          d’affichage.
        </p>
        <p>
          Pour Podman, le profil choisi dans « Environnement » indique les moteurs et leurs limites. La
          réouverture d’une sauvegarde utilise toujours le navigateur.
        </p>
        <p>Exécutez uniquement du code de confiance.</p>
      </div>
    </details>
  )
}

function Comparison({ saved, current }: { saved: Notebook; current: Notebook }) {
  const changes = useMemo(() => compareVersions(saved, current), [saved, current])
  return (
    <div className="mt-3 space-y-2 rounded-md bg-muted p-3 text-xs">
      {!changes.length ? (
        <p>Le contenu est identique.</p>
      ) : (
        <>
          <p className="font-medium">Changements depuis la sauvegarde</p>
          <p className="text-muted-foreground">
            {changes.length} écart{changes.length === 1 ? '' : 's'}. Les extraits montrent le premier
            changement de chaque contenu.
          </p>
          <ol className="max-h-80 space-y-3 overflow-y-auto" aria-label="Différences">
            {changes.map(({ cell, change, before, after }, i) => (
              <li key={i} className="space-y-1">
                <p className="font-medium">
                  {cell} <span className="ml-2">{change}</span>
                </p>
                {before !== undefined && (
                  <pre className="whitespace-pre-wrap text-destructive">
                    <span className="sr-only">Avant </span>− {before || '(vide)'}
                  </pre>
                )}
                {after !== undefined && (
                  <pre className="whitespace-pre-wrap text-primary">
                    <span className="sr-only">Après </span>+ {after || '(vide)'}
                  </pre>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  )
}

type Props = {
  doc: Notebook
  drafts: Drafts
  localNotebookId: string
  onRestore: (doc: Notebook, info: LocalVersion | DraftInfo) => void
  onSaved: (doc: Notebook, id: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}
type Action = { type: 'save'; doc: Notebook } | { type: 'delete'; version: LocalVersion }

export function Versions({
  doc,
  drafts,
  localNotebookId,
  onRestore,
  onClose,
  onSaved,
  onDelete,
}: Props) {
  const [versions, setVersions] = useState<LocalVersion[]>([])
  const [selected, setSelected] = useState<{ id: string; doc: Notebook }>()
  const [action, setAction] = useState<Action>()
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    listVersions()
      .then((items) => {
        if (active) setVersions(items)
      })
      .catch(() => {
        if (active) setError(unavailable)
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function confirm() {
    if (!action || busy) return
    setBusy(true)
    try {
      if (action.type === 'save') {
        const saved = await saveVersion(action.doc, label, localNotebookId)
        onSaved(action.doc, saved.id)
        setVersions((items) => [saved, ...items])
        toast.success('Sauvegarde créée dans ce navigateur.')
      } else {
        const id = action.version.id
        await deleteVersion(id)
        onDelete(id)
        setVersions((items) => items.filter((item) => item.id !== id))
        if (selected?.id === id) setSelected(undefined)
        toast.success('Sauvegarde supprimée.')
      }
      setAction(undefined)
    } catch {
      toast.error(
        action.type === 'save'
          ? 'Enregistrement impossible. Vérifiez l’espace disponible ou exportez le carnet.'
          : 'Suppression impossible. Rouvrez ce panneau.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function open(version: LocalVersion, compare: boolean) {
    const { id } = version
    if (busy) return
    if (compare && selected?.id === id) return setSelected(undefined)
    setBusy(true)
    try {
      const saved = await readVersion(id)
      if (compare) setSelected({ id, doc: saved })
      else onRestore(saved, version)
    } catch {
      toast.error('Impossible de lire cette sauvegarde.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PanelFrame
      title="Historique du carnet"
      icon={History}
      close={onClose}
      closeLabel="Fermer l’historique du carnet"
      bodyClass="px-4 pt-4 pb-6 text-cell leading-5 wrap-anywhere"
    >
      <DraftPanel drafts={drafts} doc={doc} onRecover={onRestore} />
      <h3 className="mb-1 font-medium">Sauvegardes manuelles</h3>
      <p className="mb-3 text-muted-foreground">
        Comparez une sauvegarde au carnet actuel ou ouvrez une copie.
      </p>
      <Button
        size="sm"
        className="mb-4 w-full"
        disabled={busy || !!error}
        onClick={() => {
          setLabel('')
          setAction({ type: 'save', doc })
        }}
      >
        <Plus />
        Créer une sauvegarde
      </Button>
      <Environments />
      <h3 className="mt-4 font-medium">Dans ce navigateur</h3>
      {error ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : (
        !versions.length && (
          <p className="mt-2 text-muted-foreground" role="status">
            {busy ? 'Lecture des sauvegardes…' : 'Aucune sauvegarde sur ce site.'}
          </p>
        )
      )}
      {versions.map((version) => (
        <article key={version.id} className="border-b py-3 last:border-0">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <h4 className="font-medium">{version.label || version.title || 'Sans titre'}</h4>
              {version.label && <p className="text-muted-foreground">{version.title}</p>}
              <p className="text-xs leading-5 text-muted-foreground">
                <time dateTime={version.savedAt}>{date.format(new Date(version.savedAt))}</time>
                <span className="ml-2">
                  {version.count} cellule{version.count > 1 ? 's' : ''}
                </span>
              </p>
            </div>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={'Supprimer la sauvegarde ' + (version.label || version.title)}
              disabled={busy}
              onClick={() => setAction({ type: 'delete', version })}
            >
              <Trash2 />
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => open(version, false)}>
              <Copy />
              Ouvrir une copie
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-expanded={selected?.id === version.id}
              onClick={() => open(version, true)}
            >
              {selected?.id === version.id ? 'Masquer' : 'Comparer'}
            </Button>
          </div>
          {selected?.id === version.id && <Comparison saved={selected.doc} current={doc} />}
        </article>
      ))}
      {action?.type === 'save' && (
        <Modal
          title="Créer une sauvegarde locale"
          body={
            'Toute personne utilisant ce profil de navigateur pourra lire « ' +
            action.doc.title +
            ' » en clair, données intégrées comprises.'
          }
          dismissible={!busy}
          close={() => !busy && setAction(undefined)}
        >
          <label className={ui.formField}>
            Nom de la sauvegarde (facultatif)
            <input
              name="nom-sauvegarde"
              autoComplete="off"
              className="mt-2 block h-9 w-full rounded-md border bg-background px-3 text-sm font-normal"
              value={label}
              placeholder="Avant la nouvelle règle…"
              maxLength={80}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <p className={ui.muted}>
            Effacer les données du site peut supprimer cette sauvegarde. Pour une copie indépendante,
            exportez le carnet.
          </p>
          <details className="border-t pt-2 text-ui">
            <Summary>Contenu et confidentialité</Summary>
            <p className={ui.muted}>
              La sauvegarde contient les notes, le code, les paramètres et les données intégrées, y
              compris les informations sensibles. Elle exclut les résultats, le journal et les clés de
              configuration.
            </p>
          </details>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={busy}>
                Annuler
              </Button>
            </DialogClose>
            <Button disabled={busy} onClick={confirm}>
              Créer la sauvegarde
            </Button>
          </DialogFooter>
        </Modal>
      )}
      {action?.type === 'delete' && (
        <Modal
          title="Supprimer cette sauvegarde ?"
          body={
            'Cette action supprimera définitivement « ' +
            (action.version.label || action.version.title) +
            ' » du ' +
            date.format(new Date(action.version.savedAt)) +
            '. Le carnet actif reste inchangé.'
          }
          dismissible={!busy}
          close={() => !busy && setAction(undefined)}
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={busy}>
                Annuler
              </Button>
            </DialogClose>
            <Button variant="destructive" disabled={busy} onClick={confirm}>
              Supprimer
            </Button>
          </DialogFooter>
        </Modal>
      )}
    </PanelFrame>
  )
}
