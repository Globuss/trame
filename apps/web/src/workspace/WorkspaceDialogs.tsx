import { RunWithProfile } from '@/runners/RunnerControl'
import { CommandPalette } from './CommandPalette'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { Help, Modal } from '@/features/Panels'
import { ImportDialog } from '@/features/ImportDialog'
import { TableImportDialog } from '@/features/TableImportDialog'
import { Sharing } from '@/features/Sharing'
import { QueryDialog } from '@/features/QueryDialog'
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
  } = workspace
  const { busy, previous, chooseFile, paste, loadTables, input, importFile } = files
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
          if (f) void files.importSelected(f)
        }}
      />
      {overlay === 'commands' && (
        <CommandPalette navigation={navigation} workspace={workspace} files={files} add={commands.add} />
      )}
      {overlay === 'import' && (
        <ImportDialog
          next={files.next}
          close={files.cancelImport}
          error={files.importError}
          setError={files.setImportError}
          busy={busy}
          parquet={previous?.parquet}
          delimited={previous?.delimited}
          linkDelimited={
            navigation.appMode && previous?.type === 'data' ? undefined : files.linkDelimited
          }
          environment={workspace.state.environment}
          replace={previous?.type === 'data' ? previous.name : undefined}
          empty={
            previous?.type === 'data' &&
            !previous.delimited &&
            !previous.parquet &&
            /^\s*(?:\[\s*\])?$/.test(previous.source)
          }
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
      {(overlay === 'help' || overlay === 'privacy') && (
        <Help privacy={overlay === 'privacy'} close={close} />
      )}
      {typeof overlay === 'object' &&
        ('execute' in overlay ? (
          <RunWithProfile
            session={session}
            cells={doc.cells.filter((cell) => overlay.execute.has(cell.id))}
            close={close}
            run={() => workspace.run(overlay.target, overlay.refresh)}
          />
        ) : 'query' in overlay ? (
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
        ) : 'collection' in overlay ? (
          <TableImportDialog
            collection={overlay.collection}
            reader={overlay.reader}
            replace={overlay.replace}
            selectOne={!!overlay.target.next}
            commit={(tables) => loadTables(tables, overlay.target)}
            close={files.cancelImport}
          />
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
