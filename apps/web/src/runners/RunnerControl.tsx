import { Boxes, ChevronRight, Monitor, RefreshCw } from 'lucide-react'
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import * as ui from '@/components/ui/notebook'
import type { Session } from '@/lib/session'
import { useRunnerControl } from './useRunnerControl'
import { labels } from './application/capabilities'

function fileLimit(mib: number) {
  return mib % 1024 === 0
    ? (mib / 1024).toLocaleString('fr-FR') + ' Gio'
    : mib.toLocaleString('fr-FR') + ' Mio'
}

export function RunnerControl({ session, inline = false }: { session: Session; inline?: boolean }) {
  const {
    environment,
    hasMatch,
    catalog,
    open,
    setOpen,
    choose,
    chosen,
    selected,
    disabled,
    show,
    apply,
  } = useRunnerControl(session, inline)
  const Icon = environment ? Boxes : Monitor
  return (
    <Dialog open={open} onOpenChange={(value) => (value ? show() : setOpen(false))}>
      <DialogTrigger asChild>
        {inline ? (
          <Button size="sm" variant="outline">
            <Boxes />
            Choisir un environnement
          </Button>
        ) : (
          <button
            className={ui.navAction}
            aria-haspopup="dialog"
            aria-label="Choisir l’environnement de calcul"
          >
            <Icon />
            <span className="truncate">
              {environment ? 'Podman (' + environment.label + ')' : 'Environnement'}
            </span>
            <ChevronRight className="ml-auto text-sidebar-label" />
          </button>
        )}
      </DialogTrigger>
      <DialogContent className={ui.modal}>
        <DialogTitle>Environnement de calcul</DialogTitle>
        <DialogDescription>
          Ce choix s’applique à ce carnet dans cet onglet. Changer d’environnement réinitialise les
          résultats affichés.
        </DialogDescription>
        <fieldset className="space-y-2 text-ui">
          <legend className="sr-only">Lieu d’exécution</legend>
          <label className={option}>
            <input
              type="radio"
              name="runtime"
              checked={chosen === 'browser'}
              onChange={() => choose('browser')}
            />
            <span>
              Navigateur<small>Les calculs et les fichiers restent dans cet onglet.</small>
            </span>
          </label>
          {catalog.data?.profiles.map((p) => (
            <label key={p.version} className={option}>
              <input
                type="radio"
                name="runtime"
                disabled={!catalog.data.available || catalog.isError}
                checked={chosen === p.version}
                onChange={() => choose(p.version)}
              />
              <span>
                Podman ({p.label})<small>{p.languages.map((lang) => labels[lang]).join(', ')}</small>
                <small>
                  {p.cpus} CPU, {p.memoryMiB} Mio de mémoire, {p.timeoutMs / 1000} s par cellule
                </small>
              </span>
            </label>
          ))}
        </fieldset>
        {catalog.isFetching ? (
          <p role="status" className={ui.muted}>
            Vérification du serveur…
          </p>
        ) : catalog.isError || !catalog.data?.available ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className={ui.muted}>
              {catalog.isError
                ? catalog.error.message
                : catalog.data?.enabled
                  ? 'Podman rootless est indisponible. Vérifiez la machine sur le serveur.'
                  : 'Le serveur fonctionne en mode navigateur. Pour activer les profils locaux, démarrez Trame avec npm run start:podman.'}
            </p>
            <Button size="sm" variant="ghost" onClick={() => void catalog.refetch()}>
              <RefreshCw />
              Réessayer
            </Button>
          </div>
        ) : null}
        {inline && catalog.data?.available && !catalog.isError && !catalog.isFetching && !hasMatch && (
          <p role="status" className={ui.muted}>
            Aucun profil ne couvre tout ce carnet. Vérifiez les moteurs disponibles et les liaisons de
            fonctions avant de lancer les calculs.
          </p>
        )}
        {selected && (
          <div className="space-y-2 border-l-2 border-primary pl-3 text-ui leading-relaxed">
            <p>
              Le serveur local recevra le code exécuté et ses entrées liées.{' '}
              {selected.languages.includes('duckdb') && selected.maxFileMiB > 0
                ? 'Chaque lecture, aperçu inclus, envoie une copie temporaire du fichier Parquet complet. Limite de ' +
                  fileLimit(selected.maxFileMiB) +
                  ' par calcul.'
                : 'Ce profil ne permet pas de joindre des fichiers Parquet.'}
            </p>
            <p className="text-muted-foreground">
              Un conteneur par cellule, sans mode interactif ni appels de fonctions entre langages.
              Utilisez uniquement des carnets de confiance.
            </p>
          </div>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Annuler</Button>
          </DialogClose>
          <Button disabled={disabled} onClick={apply}>
            {selected ? 'Autoriser ce profil' : 'Utiliser le navigateur'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
const option =
  'flex cursor-pointer items-start gap-3 rounded-lg border p-3 font-medium transition-colors hover:bg-paper has-checked:border-ring has-checked:bg-active/40 has-disabled:cursor-default [&_input]:mt-1 [&_small]:mt-1 [&_small]:block [&_small]:text-xs [&_small]:font-normal [&_small]:text-subtle'
