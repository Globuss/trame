import { CommandPalette } from './CommandPalette'
import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import * as ui from '@/components/ui/notebook'
import { Help, NameDialog, Modal, ImportDialog } from '@/features/Panels'
import { Sharing } from '@/features/Sharing'
import { QueryDialog } from '@/features/QueryDialog'
import { Glyph } from '@/features/Common'
import { safe } from './errors'
import type { CellCommands } from './cellCommands'
import type { FileImport } from './useFileImport'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { navigation: Navigation; workspace: Workspace; commands: CellCommands; files: FileImport }

export function WorkspaceDialogs({ navigation, workspace, commands, files }: Props) {
  const { overlay, close, switchView, setOverlay } = navigation
  const {
    session,
    state: { doc, running },
    createNotebook,
  } = workspace
  const { busy, previous, chooseFile, paste, loadRows, input, importFile } = files
  const { createQuery } = commands
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importFile(f)
        }}
      />
      {overlay === 'commands' && (
        <CommandPalette navigation={navigation} workspace={workspace} files={files} add={commands.add} />
      )}
      {overlay === 'import' && (
        <ImportDialog
          close={close}
          error={files.importError}
          setError={files.setImportError}
          busy={busy}
          parquet={previous?.parquet}
          replace={previous?.name}
          choose={chooseFile}
          drop={importFile}
          paste={paste}
        />
      )}
      {overlay === 'export' && (
        <Sharing
          doc={doc}
          close={close}
          running={!!running}
          markExported={() => session.markExported()}
          preview={() => {
            close()
            switchView('app')
          }}
          report={() => setOverlay('report')}
        />
      )}
      {(overlay === 'new' || overlay === 'rename') && (
        <NameDialog
          close={close}
          initial={overlay === 'rename' ? doc.title : undefined}
          confirm={(title) => {
            if (overlay === 'new') createNotebook(title)
            else safe(() => session.dispatch({ type: 'rename', title }))
            close()
          }}
        />
      )}
      {(overlay === 'help' || overlay === 'privacy') && (
        <Help privacy={overlay === 'privacy'} close={close} />
      )}
      {typeof overlay === 'object' &&
        ('query' in overlay ? (
          <QueryDialog
            table={overlay.query}
            initialRevision={overlay.revision}
            registry={session.registry}
            output={workspace.state.results[overlay.query.id]}
            close={close}
            create={(sql, execute, engine) =>
              safe(() => createQuery(overlay.query, sql, execute, engine))
            }
          />
        ) : 'tables' in overlay ? (
          <Modal
            title="Sélectionner une feuille"
            body="Seule la feuille choisie entrera dans le carnet. Pour croiser deux feuilles, importez le classeur une seconde fois."
            close={close}
          >
            {overlay.tables.map((t) => (
              <button
                className={ui.fileFormat + ' ' + 'min-w-0'}
                key={t.name}
                onClick={() => safe(() => loadRows(t, overlay.target))}
              >
                <Glyph type="data" />
                <span className="min-w-0">
                  <b>
                    {t.name}, {t.rows.length} ligne{t.rows.length > 1 ? 's' : ''}
                  </b>
                  <small className="truncate">{Object.keys(t.rows[0]).join(', ')}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
            {!!overlay.skipped.length && (
              <details className={ui.queryFields}>
                <Summary leading>Feuilles ignorées ({overlay.skipped.length})</Summary>
                {overlay.skipped.map((message, i) => (
                  <p key={i} className={ui.muted + ' ' + 'mt-2 wrap-anywhere'}>
                    {message}
                  </p>
                ))}
              </details>
            )}
          </Modal>
        ) : (
          <Modal title={overlay.title} body={overlay.description} close={close}>
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="outline">Annuler</Button>
              </DialogClose>
              <Button
                variant={overlay.danger ? 'destructive' : 'default'}
                onClick={() => {
                  close()
                  safe(overlay.action)
                }}
              >
                {overlay.confirm}
              </Button>
            </DialogFooter>
          </Modal>
        ))}
    </>
  )
}
