import { useState } from 'react'
import { FileText, FileUp, Layers3, Pencil, SlidersHorizontal, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { AddBlock } from '@/features/Common'
import { ApplicationForm } from '@/features/ApplicationForm'
import { NotebookCells } from './NotebookCells'
import type { CellCommands } from './cellCommands'
import type { FileImport } from './useFileImport'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { navigation: Navigation; workspace: Workspace; files: FileImport; commands: CellCommands }

export function NotebookDocument({ navigation, workspace, files, commands }: Props) {
  const { notebook, reading, appMode, switchView, togglePanel, setOverlay } = navigation
  const { state, session, untrusted, missing } = workspace
  const { doc } = state
  const { askImport, busy, importFile } = files
  const { add } = commands
  const [dropping, showDrop] = useState(false)
  return (
    <div
      className="@container min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scroll-pt-4"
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
      <main
        id="document"
        tabIndex={-1}
        key={doc.id}
        data-application={appMode ? '' : undefined}
        data-reading={reading ? '' : undefined}
        className="group/doc mx-auto w-[min(57rem,89%)] animate-in fade-in duration-200 ease-paper focus:outline-none pt-[clamp(1.375rem,3.4vh,2.75rem)] pb-24 @max-[720px]:w-[calc(100%-2.375rem)] @max-[720px]:pt-6 @max-[545px]:w-[calc(100%-1.625rem)] data-reading:[&>section]:mb-6"
      >
        <div className="mb-1.5 flex items-center justify-between gap-4 @max-[545px]:items-start @max-[545px]:gap-2 [&_h1]:min-w-0 [&_h1]:text-[clamp(2rem,5cqi,2.875rem)] [&_h1]:leading-tight [&_h1]:font-[680] [&_h1]:tracking-[-0.045em] [&_h1]:wrap-anywhere [&_h1]:text-heading @max-[545px]:[&_h1]:text-[clamp(1.625rem,8cqi,2rem)] [&_h1_button]:max-w-full [&_h1_button]:text-left [&_h1_svg]:ml-3 [&_h1_svg]:inline-block [&_h1_svg]:size-4 [&_h1_svg]:align-middle [&_h1_svg]:text-muted-foreground [&_h1_svg]:opacity-0 [&_h1_svg]:transition-opacity [&_h1_button:is(:hover,:focus-visible)_svg]:opacity-100 @max-[545px]:[&_h1_svg]:hidden">
          <h1>
            {reading ? (
              doc.title
            ) : (
              <button onClick={() => setOverlay('rename')} aria-label={'Renommer ' + doc.title}>
                {doc.title || 'Sans titre'}
                <Pencil />
              </button>
            )}
          </h1>
          {reading ? (
            <Button
              variant="outline"
              size="sm"
              className="min-[1000px]:hidden"
              onClick={() => switchView('edit')}
            >
              <Pencil />
              Modifier
            </Button>
          ) : (
            <AddBlock onPick={(t) => add(t, doc.cells.length)} />
          )}
        </div>
        {state.environment && (
          <p role="status" className="my-2 flex flex-wrap items-center gap-x-2 text-xs text-subtle">
            <strong className="text-primary">Podman ({state.environment.label})</strong>
            <span>
              {state.running
                ? 'Exécution sur le serveur local…'
                : 'Le serveur local reçoit le code et les entrées liées, y compris les fichiers Parquet.'}
            </span>
          </p>
        )}
        {state.interactive && (
          <button
            className="mb-3 -ml-2 flex items-center gap-2 rounded-md px-2 py-1 text-xs text-primary hover:bg-paper"
            onClick={() => togglePanel('engine')}
          >
            <SlidersHorizontal size={14} />
            Variables partagées en mode interactif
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
          <div className="my-4 rounded-lg bg-paper p-4 text-ui [&_button]:h-auto [&_button]:max-w-full [&_button]:py-1.5 [&_button]:wrap-anywhere [&_button]:whitespace-normal">
            <p>Pour utiliser ce carnet, chargez les fichiers attendus dans les cellules de données.</p>
            <div className="flex flex-wrap gap-2 mt-3">
              {missing.map((c) => (
                <Button
                  variant="outline"
                  key={c.id}
                  size="sm"
                  onClick={() => askImport({ index: doc.cells.indexOf(c), replace: c.id })}
                >
                  <Upload />
                  {c.name}
                </Button>
              ))}
            </div>
          </div>
        )}
        {!doc.cells.length && !reading && (
          <div className="mt-8 rounded-xl border border-dashed border-input px-5 py-14 text-center [&>svg]:mx-auto [&>svg]:mb-4 [&>svg]:size-8 [&>svg]:text-primary [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:tracking-tight [&_p]:mt-2 [&_p]:mb-5 [&_p]:text-muted-foreground">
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
              <Button variant="outline" onClick={() => askImport()}>
                <Upload />
                Importer
              </Button>
            </div>
          </div>
        )}
        <NotebookCells navigation={navigation} workspace={workspace} files={files} commands={commands} />
        {!reading && !!doc.cells.length && (
          <div className="my-2 flex items-center gap-4 text-xs text-muted-foreground @max-[720px]:[&>span]:hidden">
            <AddBlock onPick={(t) => add(t, doc.cells.length)} />
            <span>
              <kbd>Alt + Entrée</kbd> pour continuer <kbd className="ml-3">/</kbd> pour les commandes
            </span>
          </div>
        )}
      </main>
    </div>
  )
}
