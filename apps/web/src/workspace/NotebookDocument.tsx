import { shortcutText } from '@/lib/shortcuts'
import { useRef, useState } from 'react'
import { FileText, FileUp, Layers3, Pencil, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { FileButton } from '@/components/ui/file-button'
import { AddBlock } from '@/features/Common'
import { ApplicationForm } from '@/features/ApplicationForm'
import { InlineTitle } from './InlineTitle'
import { FirstSteps } from './FirstSteps'
import { interactiveLabels, labels, missingKernel } from '@/runners/application/capabilities'
import { RunnerControl } from '@/runners/RunnerControl'
import { emptyNote } from './cellPlans'
import { Horizon } from './Horizon'
import { NotebookCells } from './NotebookCells'
import type { CellCommands } from './cellCommands'
import type { FileImport } from './useFileImport'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { navigation: Navigation; workspace: Workspace; files: FileImport; commands: CellCommands }

export function NotebookDocument({ navigation, workspace, files, commands }: Props) {
  const { notebook, reading, appMode, switchView, togglePanel, renaming, setRenaming } = navigation
  const { state, session, untrusted, missing } = workspace
  const { doc } = state
  const { askImport, busy, importFile } = files
  const { add } = commands
  const [dropping, showDrop] = useState(false)
  const titleButton = useRef<HTMLButtonElement>(null)
  const intro = doc.cells[0]
  const missingCell = doc.cells.find((c) => missingKernel(c, state.environment))
  const required = missingCell && missingKernel(missingCell, state.environment)
  const cover =
    !appMode &&
    !required &&
    !state.environment &&
    !state.interactive &&
    !missing.length &&
    !(intro?.type === 'markdown' && intro.source.includes('\n'))
  const firstSteps = !reading && emptyNote(doc)
  return (
    <div
      className="@container relative isolate min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scroll-pt-4 bg-canvas"
      ref={notebook}
      onDragOverCapture={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = reading || busy ? 'none' : 'copy'
        if (!reading && !busy) showDrop(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) showDrop(false)
      }}
      onDropCapture={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        showDrop(false)
        if (reading || busy) return
        if (e.dataTransfer.files.length !== 1) {
          toast.error('Déposez un seul fichier à la fois.')
          return
        }
        void importFile(e.dataTransfer.files[0], { index: doc.cells.length })
      }}
    >
      {dropping && (
        <div className="pointer-events-none sticky top-4 z-10 mx-auto -mb-13 flex h-13 w-9/10 items-center justify-center gap-2 rounded-lg border border-dashed border-primary bg-active text-primary">
          <FileUp />
          Déposer le fichier pour l’importer
        </div>
      )}
      {cover && <Horizon />}
      <main
        id="document"
        tabIndex={-1}
        key={doc.id}
        data-application={appMode ? '' : undefined}
        data-cover={cover ? '' : undefined}
        data-reading={reading ? '' : undefined}
        className="group/doc relative mx-auto w-[min(68rem,89%)] animate-in fade-in duration-200 ease-paper focus-visible:-outline-offset-2 pt-[clamp(2rem,4.7vh,3.25rem)] pb-24 @max-[720px]:w-[calc(100%-2.375rem)] @max-[720px]:pt-6 @max-[545px]:w-[calc(100%-1.625rem)] data-reading:[&>section]:mb-6 @min-[720px]:data-cover:[&>section:first-of-type_[data-note]]:max-w-[61%]"
      >
        <div className="mb-6 [&:has(+section_[data-note])]:mb-1 flex items-center justify-between gap-4 @max-[545px]:items-start @max-[545px]:gap-2">
          <h1 className="min-w-0 has-[input]:flex-1 text-document leading-tight font-[680] tracking-[-0.05em] wrap-anywhere text-balance text-heading @min-[720px]:group-data-cover/doc:max-w-[58%]">
            {reading ? (
              doc.title
            ) : renaming ? (
              <InlineTitle
                session={session}
                close={(restoreFocus) => {
                  setRenaming(false)
                  if (restoreFocus)
                    requestAnimationFrame(() => titleButton.current?.focus({ preventScroll: true }))
                }}
              />
            ) : (
              <button
                ref={titleButton}
                className="group/rename max-w-full text-left"
                onClick={() => setRenaming(true)}
                aria-label={'Renommer ' + doc.title}
              >
                {doc.title || 'Sans titre'}
                <Pencil className="ml-3 inline-block size-4 align-middle text-muted-foreground opacity-0 transition-opacity group-hover/rename:opacity-100 group-focus-visible/rename:opacity-100 @max-[545px]:hidden" />
              </button>
            )}
          </h1>
          {reading ? (
            <Button
              variant="outline"
              size="sm"
              className="min-[1100px]:hidden"
              onClick={() => switchView('edit')}
            >
              <Pencil />
              Modifier
            </Button>
          ) : (
            <AddBlock onPick={(t) => add(t, doc.cells.length)} />
          )}
        </div>
        {required && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-paper px-4 py-2 text-cell text-subtle">
            {state.environment ? (
              <>
                <p>Le profil actuel ne propose pas {labels[required]}.</p>
                <RunnerControl session={session} inline />
              </>
            ) : (
              <p>
                {labels[required]} nécessite le serveur local. Au premier lancement, Trame demandera
                votre accord.
              </p>
            )}
          </div>
        )}
        {state.environment && (
          <p role="status" className="my-2 flex flex-wrap items-center gap-x-2 text-xs text-subtle">
            <strong className="text-primary">Podman ({state.environment.label})</strong>
            <span>
              {state.running
                ? 'Exécution sur le serveur local…'
                : 'Le serveur local reçoit le code exécuté et ses entrées liées, y compris les fichiers Parquet.'}
            </span>
          </p>
        )}
        {state.interactive && (
          <button
            className="mb-3 -ml-2 flex items-center gap-2 rounded-md px-2 py-1 text-xs text-primary hover:bg-paper"
            onClick={() => togglePanel('engine')}
          >
            <SlidersHorizontal size={14} />
            {state.environment
              ? 'Mode interactif pour ' + interactiveLabels(state.environment)
              : 'Variables partagées en mode interactif'}
          </button>
        )}
        {appMode && (
          <ApplicationForm
            session={session}
            state={state}
            untrusted={untrusted}
            upload={(c) => askImport({ index: doc.cells.indexOf(c), replace: c.id })}
          />
        )}
        {!!missing.length && !reading && (
          <div className="my-4 rounded-lg bg-paper p-4 text-ui">
            <p>Pour utiliser ce carnet, chargez les fichiers attendus dans les cellules de données.</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {missing.map((c) => (
                <FileButton
                  disabled={busy}
                  key={c.id}
                  className="@max-[370px]:w-full"
                  onClick={() => askImport({ index: doc.cells.indexOf(c), replace: c.id })}
                >
                  Charger {c.name}
                </FileButton>
              ))}
            </div>
          </div>
        )}
        {!doc.cells.length && !reading && (
          <div className="mt-8 rounded-xl border border-dashed border-input bg-background px-5 py-14 text-center [&>svg]:mx-auto [&>svg]:mb-4 [&>svg]:size-8 [&>svg]:text-primary [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:tracking-tight [&_p]:mt-2 [&_p]:mb-5 [&_p]:text-muted-foreground">
            <Layers3 />
            <h2>Un carnet à composer</h2>
            <p>Ajoutez une note, un calcul ou vos propres données.</p>
            <div className="flex flex-wrap gap-2 justify-center">
              <Button onClick={() => add('markdown', 0)}>
                <FileText />
                Texte
              </Button>
              <Button variant="outline" onClick={() => add('python', 0)}>
                Python
              </Button>
              <FileButton busy={busy} onClick={() => askImport()}>
                Importer
              </FileButton>
            </div>
          </div>
        )}
        <NotebookCells navigation={navigation} workspace={workspace} files={files} commands={commands} />
        {firstSteps && <FirstSteps onPick={(t) => add(t, doc.cells.length)} busy={busy} />}
        {!reading && !!doc.cells.length && !firstSteps && (
          <div className="my-2 flex items-center gap-4 text-xs text-muted-foreground @max-[720px]:[&>span]:hidden">
            <AddBlock onPick={(t) => add(t, doc.cells.length)} />
            <span>
              <kbd>{shortcutText('insert')}</kbd> pour continuer <kbd className="ml-3">/</kbd> pour les
              commandes
            </span>
          </div>
        )}
      </main>
    </div>
  )
}
