import * as ui from '@/components/ui/notebook'
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Copy, Cpu, History, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import type { Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import type { Drafts } from '@/lib/drafts'
import {
  compareVersions,
  deleteVersion,
  listVersions,
  readVersion,
  restoredCopy,
  saveVersion,
  type LocalVersion,
} from '@/lib/versions'
import { Modal } from './Panels'
import { DraftPanel } from './Drafts'

export { DraftStatus, useDrafts } from './Drafts'

const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'medium' })
const unavailable = 'Stockage local indisponible. Exportez votre carnet en fichier Trame.'

function Environments() {
  return (
    <details className="group border-y py-3">
      <summary className="flex items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
        <Cpu size={16} /> Environnements de calcul
        <ChevronDown size={16} className="ml-auto group-open:rotate-180" />
      </summary>
      <div className="mt-3 space-y-3 text-muted-foreground">
        <p>
          Dans le navigateur, chaque cellule repart par défaut de zéro avec les entrées choisies. Le mode
          interactif conserve un état en mémoire par langage. Cet état reste hors des versions.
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
              Chaque requête repart de zéro. Après restauration, reliez les fichiers Parquet pour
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
          réouverture d’une version utilise toujours le navigateur.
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
          <p className="font-medium">Version enregistrée → carnet actif</p>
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
  onRecover: (doc: Notebook) => void
  onRestore: (doc: Notebook, version: string) => void
  onSaved: (doc: Notebook, id: string) => void
  onDelete: (id: string) => void
  onClose: () => void
}
type Action = { type: 'save'; doc: Notebook } | { type: 'delete'; version: LocalVersion }

export function Versions({ doc, drafts, onRecover, onRestore, onClose, onSaved, onDelete }: Props) {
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
        const saved = await saveVersion(action.doc, label)
        onSaved(action.doc, saved.id)
        setVersions((items) => [saved, ...items])
        toast.success('Version enregistrée dans ce navigateur.')
      } else {
        const id = action.version.id
        await deleteVersion(id)
        onDelete(id)
        setVersions((items) => items.filter((item) => item.id !== id))
        if (selected?.id === id) setSelected(undefined)
        toast.success('Version supprimée.')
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

  async function open(id: string, compare: boolean) {
    if (busy) return
    if (compare && selected?.id === id) return setSelected(undefined)
    setBusy(true)
    try {
      const saved = await readVersion(id)
      if (compare) setSelected({ id, doc: saved })
      else onRestore(restoredCopy(saved), id)
    } catch {
      toast.error('Lecture impossible. Cette version est indisponible ou invalide.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0 px-4 pb-6 text-[13px] leading-5 [overflow-wrap:anywhere]">
      <header className="mb-4 flex h-14 items-center justify-between border-b">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <History className="size-4 text-primary" />
          Versions locales
        </h2>
        <Button size="icon-sm" variant="ghost" aria-label="Fermer les versions" onClick={onClose}>
          <X />
        </Button>
      </header>
      <DraftPanel drafts={drafts} doc={doc} onRecover={onRecover} />
      <h3 className="mb-1 font-medium">Versions manuelles</h3>
      <p className="mb-3 text-muted-foreground">
        Gardez une étape pour la comparer au carnet actif ou en ouvrir une copie.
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
        Enregistrer une version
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
            {busy ? 'Lecture des versions…' : 'Aucune version enregistrée sur ce site.'}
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
              aria-label={'Supprimer la version ' + (version.label || version.title)}
              disabled={busy}
              onClick={() => setAction({ type: 'delete', version })}
            >
              <Trash2 />
            </Button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => open(version.id, false)}>
              <Copy />
              Ouvrir une copie
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-expanded={selected?.id === version.id}
              onClick={() => open(version.id, true)}
            >
              {selected?.id === version.id ? 'Masquer' : 'Comparer'}
            </Button>
          </div>
          {selected?.id === version.id && <Comparison saved={selected.doc} current={doc} />}
        </article>
      ))}
      {action?.type === 'save' && (
        <Modal
          title="Enregistrer dans ce navigateur ?"
          body={
            '« ' +
            action.doc.title +
            ' » sera conservé en clair sur ce site, dans ce profil de navigateur.'
          }
          dismissible={!busy}
          close={() => !busy && setAction(undefined)}
        >
          <label className={ui.formField}>
            Nom de la version (facultatif)
            <input
              autoComplete="off"
              className="mt-2 block h-9 w-full rounded-md border bg-background px-3 text-sm font-normal"
              value={label}
              placeholder="Avant la nouvelle règle"
              maxLength={80}
              onChange={(event) => setLabel(event.target.value)}
            />
          </label>
          <p className={ui.muted}>
            Les notes, le code, les paramètres et les données incluses seront conservés, y compris les
            informations sensibles saisies dans ces champs. Les résultats, le journal et les clés de
            configuration sont exclus.
          </p>
          <p className={ui.muted}>
            Quiconque utilise ce profil pourra lire la version. Effacer les données du site peut la
            supprimer. Exportez un fichier pour garder une sauvegarde indépendante.
          </p>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={busy}>
                Annuler
              </Button>
            </DialogClose>
            <Button disabled={busy} onClick={confirm}>
              Enregistrer ici
            </Button>
          </DialogFooter>
        </Modal>
      )}
      {action?.type === 'delete' && (
        <Modal
          title="Supprimer cette version ?"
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
    </div>
  )
}
