import { Assistant } from '@/features/Assistant'
import { Explorer } from '@/features/Explorer'
import { Inspector } from '@/features/Panels'
import { ToolsPanel } from '@/features/ToolsPanel'
import { Versions } from '@/features/Versions'
import { DetailPane } from '@/features/Workspace'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'
import type { CellCommands } from './cellCommands'

type Props = { navigation: Navigation; workspace: Workspace; commands: CellCommands }

export function WorkspaceDetails({ navigation, workspace, commands }: Props) {
  const { panel, setPanel, jump } = navigation
  const { state, session, books, drafts, openCopy, askClear } = workspace
  const { doc } = state
  const { queryTable, insertCall, copyRows } = commands
  const close = () => setPanel(undefined)
  return (
    <DetailPane key={doc.id} panel={panel}>
      {(panel) =>
        panel.type === 'ai' ? (
          <Assistant
            onCreate={openCopy}
            key={doc.id + panel.id}
            session={session}
            initialId={panel.id}
            onClose={close}
          />
        ) : panel.type === 'explore' ? (
          <Explorer
            key={doc.id + ':' + panel.id}
            session={session}
            initialId={panel.id}
            close={close}
            jump={jump}
            query={queryTable}
            insertCall={insertCall}
            copy={copyRows}
          />
        ) : panel.type === 'versions' ? (
          <Versions
            key={doc.id}
            drafts={drafts}
            localNotebookId={session.localNotebookId}
            doc={doc}
            onSaved={(d, id) => session.markSaved(d, id)}
            onDelete={(id) => books.forEach((b) => b.versionDeleted(id))}
            onRestore={workspace.restoreLocal}
            onClose={close}
          />
        ) : panel.type === 'journal' || panel.type === 'trace' ? (
          <Inspector
            state={state}
            id={panel.id}
            close={close}
            jump={jump}
            clear={askClear}
            explore={(id) => setPanel({ type: 'explore', id })}
            registry={session.registry}
          />
        ) : (
          <ToolsPanel
            key={doc.id + panel.type}
            type={panel.type}
            session={session}
            jump={jump}
            close={close}
          />
        )
      }
    </DetailPane>
  )
}
