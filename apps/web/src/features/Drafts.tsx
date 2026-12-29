import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  CircleAlert,
  Clock3,
  FolderOpen,
  HardDrive,
  HardDriveDownload,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import type { Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { Drafts } from '@/lib/drafts'
import type { Session } from '@/lib/session'
import { listDrafts, readDraft, type DraftInfo } from '@/lib/versions'
import { Modal } from './Panels'

const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'medium' })
const labels = {
  pending: 'En attente',
  saving: 'Enregistrement…',
  saved: 'Brouillon local',
  error: 'Échec local',
}

export function useDrafts(books: readonly Session[]) {
  const [drafts] = useState(() => new Drafts())
  useEffect(() => drafts.connect(books), [books, drafts])
  useEffect(() => {
    drafts.alert = (message) => toast.error(message)
    let channel: BroadcastChannel | undefined
    try {
      channel = new BroadcastChannel('trame-drafts')
      channel.onmessage = ({ data }) => drafts.refresh(typeof data === 'string' ? data : undefined)
      // Seul l’identifiant aléatoire du brouillon supprimé circule entre onglets.
      drafts.broadcast = (deleted) => channel?.postMessage(deleted ?? null)
    } catch {
      // La transaction IndexedDB vérifie aussi la révision sans ce canal.
    }
    const resume = () => {
      drafts.refresh()
      void drafts.verify()
    }
    const hide = () => drafts.flush()
    const visibility = () => (document.hidden ? hide() : resume())
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', resume)
      document.removeEventListener('visibilitychange', visibility)
      drafts.broadcast = undefined
      drafts.alert = undefined
      drafts.connect([])
      channel?.close()
    }
  }, [drafts])
  return drafts
}

type Props = { drafts: Drafts; doc: Notebook }

export function DraftStatus({
  drafts,
  doc,
  fallback,
  onClick,
}: Props & { fallback: string; onClick: () => void }) {
  useSyncExternalStore(drafts.subscribe, drafts.snapshot)
  const state = drafts.status(doc)
  const label = state ? labels[state.phase] : fallback
  const Icon =
    state?.phase === 'error'
      ? CircleAlert
      : !state
        ? HardDrive
        : state.phase === 'saved'
          ? HardDriveDownload
          : Clock3
  return (
    <Button
      variant="ghost"
      size="xs"
      className={state?.phase === 'error' ? 'text-destructive' : 'text-muted-foreground'}
      aria-label={label + '. Ouvrir les versions locales'}
      title="Brouillons et versions locales"
      onClick={onClick}
    >
      <Icon />
      {label}
    </Button>
  )
}

type Action = { type: 'enable'; doc: Notebook } | { type: 'delete'; info: DraftInfo }

export function DraftPanel({
  drafts,
  doc,
  onRecover,
}: Props & { onRecover: (doc: Notebook, info: DraftInfo) => void }) {
  useSyncExternalStore(drafts.subscribe, drafts.snapshot)
  const catalog = drafts.catalog()
  const state = drafts.status(doc)
  const [items, setItems] = useState<DraftInfo[]>([])
  const [action, setAction] = useState<Action>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let live = true
    listDrafts()
      .then((rows) => {
        if (!live) return
        setItems(rows)
        setError(false)
      })
      .catch(() => {
        if (live) setError(true)
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [catalog])

  async function recover(info: DraftInfo) {
    setBusy(true)
    try {
      onRecover(await readDraft(info), info)
    } catch {
      toast.error('Lecture impossible. Le brouillon a changé, a été supprimé ou est invalide.')
      drafts.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function confirm() {
    if (!action || busy) return
    setBusy(true)
    try {
      if (action.type === 'enable') drafts.enable(action.doc)
      else {
        await drafts.remove(action.info)
        toast.success('Brouillon supprimé.')
      }
    } catch {
      toast.error(
        action.type === 'enable'
          ? 'Activation impossible. Vérifiez le carnet puis réessayez.'
          : 'Suppression impossible. Vérifiez la dernière version du brouillon.',
      )
      drafts.refresh()
    } finally {
      setBusy(false)
      setAction(undefined)
    }
  }

  return (
    <section className="mb-4 space-y-2 border-b pb-4" aria-label="Brouillons locaux">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Brouillon automatique</h3>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            if (state) {
              drafts.disable(doc)
              toast.success('Enregistrement arrêté. Les copies locales restent disponibles.')
            } else setAction({ type: 'enable', doc })
          }}
        >
          {state ? 'Désactiver' : 'Activer'}
        </Button>
      </div>
      {state?.phase === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            Échec de la sauvegarde. Vérifiez l’espace disponible ou exportez ce carnet avant de quitter.
          </p>
          <Button size="sm" variant="outline" onClick={() => drafts.retry(doc)}>
            <RefreshCw /> Réessayer
          </Button>
        </div>
      ) : (
        <p role="status" className="text-muted-foreground">
          {!state
            ? 'Désactivé pour ce carnet. Vous pouvez garder une copie à jour dans ce navigateur.'
            : state.phase === 'saved' && state.saved
              ? 'Enregistré sur cet appareil le ' + date.format(new Date(state.saved.savedAt)) + '.'
              : (state.phase === 'pending' ? 'En attente. ' : 'Enregistrement en cours. ') +
                'Gardez cet onglet ouvert.'}
        </p>
      )}
      {error ? (
        <div className="space-y-1">
          <p role="alert" className="text-destructive">
            Lecture des brouillons impossible.
          </p>
          <Button variant="outline" size="sm" onClick={() => drafts.refresh()}>
            Actualiser
          </Button>
        </div>
      ) : loading ? (
        <p className="text-muted-foreground">Lecture des brouillons…</p>
      ) : (
        items.length > 0 && (
          <>
            <h4 className="pt-1 font-medium">Reprendre un brouillon ({items.length})</h4>
            <p className="text-xs text-muted-foreground">
              Chaque reprise ouvre une copie indépendante, sans exécution ni sauvegarde automatique.
            </p>
            <ul className="max-h-60 divide-y overflow-y-auto rounded-md border">
              {items.map((info) => (
                <li key={info.id} className="space-y-1 p-2">
                  <p className="font-medium">{info.title || 'Sans titre'}</p>
                  <p className="text-xs text-muted-foreground">
                    <time dateTime={info.savedAt}>{date.format(new Date(info.savedAt))}</time>
                    {state?.id === info.id && <span className="ml-2">Ce carnet</span>}
                  </p>
                  <div className="flex items-center justify-between">
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => recover(info)}>
                      <FolderOpen /> Reprendre
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      disabled={busy}
                      aria-label={'Supprimer le brouillon ' + info.title}
                      onClick={() => setAction({ type: 'delete', info })}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )
      )}
      {action && (
        <Modal
          title={action.type === 'enable' ? 'Activer pour ce carnet ?' : 'Supprimer le brouillon ?'}
          body={
            action.type === 'enable'
              ? 'Trame enregistrera « ' +
                action.doc.title +
                ' » en clair dans ce navigateur, maintenant puis après une pause de frappe. Ce choix vaut pour ce carnet dans cet onglet.'
              : 'La copie locale de « ' +
                action.info.title +
                ' » du ' +
                date.format(new Date(action.info.savedAt)) +
                ' sera supprimée et sa sauvegarde automatique arrêtée. Les carnets ouverts et les versions manuelles resteront intacts.'
          }
          dismissible={!busy}
          close={() => !busy && setAction(undefined)}
        >
          {action.type === 'enable' && (
            <div className="space-y-2 text-sm text-muted-foreground">
              <p>
                Les notes, le code, les paramètres et les données intégrées peuvent contenir des
                informations sensibles. Tout utilisateur de ce profil pourra les lire. Les résultats, le
                journal et les fichiers liés sont exclus.
              </p>
              <p>
                Désactiver arrête les futures sauvegardes. La corbeille efface le brouillon. Exportez un
                fichier pour vous protéger d’un effacement des données du site.
              </p>
            </div>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" disabled={busy}>
                Annuler
              </Button>
            </DialogClose>
            <Button
              variant={action.type === 'delete' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={confirm}
            >
              {action.type === 'enable' ? 'Activer pour ce carnet' : 'Supprimer'}
            </Button>
          </DialogFooter>
        </Modal>
      )}
    </section>
  )
}
