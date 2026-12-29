import { Boxes, ChevronRight, Monitor, RefreshCw } from 'lucide-react'
import type { Cell } from '@trame/domain'
import {
  Dialog,
  DialogTrigger,
  ConditionalDialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import * as ui from '@/components/ui/notebook'
import type { Session } from '@/lib/session'
import { useRunnerControl, useRunWithProfile } from './useRunnerControl'
import {
  callsPython,
  callsRust,
  interactiveLabels,
  labels,
  missingKernel,
  needsPythonView,
} from './application/capabilities'
import type { RunnerProfile } from './application/execution'
import {
  KernelHelpNotice,
  functionNotice,
  linkedFileNotice,
  pythonNotice,
  unavailableNotice,
} from './profileNotices'

export function RunnerControl({ session, inline = false }: { session: Session; inline?: boolean }) {
  const {
    environment,
    hasMatch,
    catalog,
    ready,
    open,
    setOpen,
    choose,
    chosen,
    selected,
    missingPythonCalls,
    missingRustCalls,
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
          <ProfileChoices
            profiles={catalog.data?.profiles ?? []}
            chosen={chosen}
            choose={choose}
            disabled={!ready}
          />
        </fieldset>
        <CatalogStatus catalog={catalog} />
        {inline && ready && !hasMatch && (
          <p role="status" className={ui.muted}>
            Aucun profil ne couvre tout ce carnet. Vérifiez les moteurs disponibles et les liaisons de
            fonctions avant de lancer les calculs.
          </p>
        )}
        {selected && (
          <div className="space-y-2 border-l-2 border-primary pl-3 text-ui leading-relaxed">
            <p>
              Le serveur local recevra le code exécuté et ses entrées liées. {linkedFileNotice(selected)}
            </p>
            <KernelHelpNotice profile={selected} />
            {missingRustCalls && (
              <p role="status" className="text-warning">
                Ce profil ne permet pas d’appeler les fonctions Rust de ce carnet. Choisissez un profil
                qui accepte ces appels.
              </p>
            )}
            {missingPythonCalls && (
              <p role="status" className="text-warning">
                Ce profil ne permet pas les appels Python de ce carnet. Pour les activer, reconstruisez
                les images Podman puis redémarrez Trame.
              </p>
            )}
            <p className="text-muted-foreground">
              {functionNotice(selected)} {selected.pythonFunctions && pythonNotice(selected)} Utilisez
              uniquement des carnets de confiance.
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

function CatalogStatus({
  catalog,
  unavailable,
}: Pick<ReturnType<typeof useRunnerControl>, 'catalog'> & {
  unavailable?: string
}) {
  if (catalog.isFetching)
    return (
      <p role="status" className={ui.muted}>
        Vérification du serveur…
      </p>
    )
  if (
    !unavailable &&
    !catalog.isPaused &&
    !catalog.isError &&
    catalog.data?.enabled &&
    catalog.data.available
  )
    return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="status" className={ui.muted}>
        {unavailable ??
          (catalog.isPaused
            ? 'La connexion est interrompue. Vérifiez le réseau.'
            : catalog.isError
              ? catalog.error.message
              : catalog.data?.enabled
                ? 'Le moteur de calcul est indisponible. Vérifiez que Podman est démarré sur le serveur.'
                : 'Seul le navigateur est activé. Pour utiliser le serveur local, démarrez Trame avec npm run start:podman.')}
      </p>
      <Button size="sm" variant="ghost" onClick={() => void catalog.refetch()}>
        <RefreshCw />
        Réessayer
      </Button>
    </div>
  )
}

function ProfileChoices({
  profiles,
  chosen,
  choose,
  disabled = false,
}: {
  profiles: RunnerProfile[]
  chosen: string
  choose: (version: string) => void
  disabled?: boolean
}) {
  return (
    <>
      {profiles.map((p) => (
        <label key={p.version} className={option}>
          <input
            type="radio"
            name="runtime"
            disabled={disabled}
            checked={chosen === p.version}
            onChange={() => choose(p.version)}
          />
          <span>
            Podman ({p.label})<small>{p.languages.map((lang) => labels[lang]).join(', ')}</small>
            <small>
              {p.cpus} CPU, {p.memoryMiB} Mio de mémoire, {p.timeoutMs / 1000} s par cellule
            </small>
            {interactiveLabels(p) && (
              <small>Mode interactif disponible pour {interactiveLabels(p)}</small>
            )}
          </span>
        </label>
      ))}
    </>
  )
}

type RunWithProfileProps = {
  session: Session
  cells: Cell[]
  close: () => void
  run: () => void
}

export function RunWithProfile({ session, cells, close, run }: RunWithProfileProps) {
  const { environment, catalog, ready, profiles, selected, hasFiles, choose, disabled, apply } =
    useRunWithProfile(session, cells)
  const needsPythonFunctions = cells.some(callsPython)
  const needsRustFunctions = cells.some(callsRust)
  const readsView = needsPythonView(cells)
  const replaceProfile = environment && needsRustFunctions && !environment.rustFunctions
  const required = cells.map((cell) => missingKernel(cell)).find((language) => language)
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent className={ui.modal}>
        <DialogTitle>
          {replaceProfile
            ? 'Changer de profil pour appeler Rust ?'
            : readsView
              ? 'Lire la vue complète dans Python ?'
              : 'Exécuter ' + (required ? labels[required] : 'le calcul') + ' sur le serveur local ?'}
        </DialogTitle>
        <DialogDescription>
          {replaceProfile &&
            'La version active du profil « ' +
              environment.label +
              ' » ne permet pas les appels de fonctions Rust. '}
          Le serveur recevra le code exécuté et les entrées liées.{' '}
          {readsView &&
            'DuckDB prépare toutes les lignes sélectionnées dans un fichier temporaire. Python le lit sans accès aux fichiers sources. '}
          Autoriser un profil réinitialise les résultats de ce carnet dans cet onglet.
        </DialogDescription>
        <CatalogStatus
          catalog={catalog}
          unavailable={
            ready && !selected ? unavailableNotice(cells, catalog.data?.profiles ?? []) : undefined
          }
        />
        {selected &&
          (profiles.length > 1 ? (
            <fieldset className="space-y-2 text-ui">
              <legend className="mb-2 font-medium">Profil de calcul</legend>
              <ProfileChoices profiles={profiles} chosen={selected.version} choose={choose} />
            </fieldset>
          ) : (
            <p className="flex items-center gap-2 text-ui font-medium text-heading">
              <Boxes aria-hidden="true" className="size-4 text-primary" />
              Profil {selected.label}
            </p>
          ))}
        {selected &&
          (hasFiles ||
            selected.reuseParquet ||
            interactiveLabels(selected) ||
            needsPythonFunctions ||
            needsRustFunctions) && (
            <div className={ui.muted}>
              {needsRustFunctions && <p>{functionNotice(selected)}</p>}
              {needsPythonFunctions && <p>{pythonNotice(selected)}</p>}
              {(hasFiles || selected.reuseParquet) && <p>{linkedFileNotice(selected)}</p>}
              <KernelHelpNotice profile={selected} />
            </div>
          )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Annuler</Button>
          </DialogClose>
          {selected && (
            <Button
              disabled={disabled}
              onClick={() => {
                if (!apply()) return
                close()
                run()
              }}
            >
              Autoriser et exécuter
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </ConditionalDialog>
  )
}
