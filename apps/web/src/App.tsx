import { Report } from '@/features/Report'
import { preventFileNavigation } from '@/features/useFileDrop'
import { cellCommands } from './workspace/cellCommands'
import { NotebookDocument } from './workspace/NotebookDocument'
import { Sidebar } from './workspace/Sidebar'
import { Toolbar } from './workspace/Toolbar'
import { useFileImport } from './workspace/useFileImport'
import { mobile, useNavigation } from './workspace/useNavigation'
import { useShortcuts } from './workspace/useShortcuts'
import { useWorkspace } from './workspace/useWorkspace'
import { WorkspaceDetails } from './workspace/WorkspaceDetails'
import { WorkspaceDialogs } from './workspace/WorkspaceDialogs'

export default function App() {
  const navigation = useNavigation()
  const workspace = useWorkspace(navigation)
  const files = useFileImport(workspace, navigation)
  const commands = cellCommands(workspace, navigation, files)
  useShortcuts(workspace, navigation)

  const { overlay, side, close } = navigation
  const { doc, results } = workspace.state
  return (
    <>
      {overlay === 'report' && <Report doc={doc} results={results} close={close} />}
      <div
        className={overlay === 'report' ? 'hidden' : 'flex h-dvh overflow-hidden'}
        onDragOver={preventFileNavigation}
        onDrop={preventFileNavigation}
      >
        <a className="absolute -top-20 left-2 z-60 bg-background p-2 focus:top-2" href="#document">
          Aller au carnet
        </a>
        <Sidebar workspace={workspace} navigation={navigation} files={files} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={side && mobile()}>
          <Toolbar workspace={workspace} navigation={navigation} />
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <NotebookDocument
              workspace={workspace}
              navigation={navigation}
              files={files}
              commands={commands}
            />
            <WorkspaceDetails workspace={workspace} navigation={navigation} commands={commands} />
          </div>
        </div>
        <WorkspaceDialogs
          workspace={workspace}
          navigation={navigation}
          files={files}
          commands={commands}
        />
      </div>
    </>
  )
}
