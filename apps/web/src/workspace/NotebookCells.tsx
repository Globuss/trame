import { Fragment, useMemo, useRef, useState } from 'react'
import { GripVertical } from 'lucide-react'
import { CellView } from '@/features/CellView'
import { indexCells } from '@/features/cell/useCellView'
import { AddBlock } from '@/features/Common'
import type { CellCommands } from './cellCommands'
import { safe } from './errors'
import type { FileImport } from './useFileImport'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { navigation: Navigation; workspace: Workspace; files: FileImport; commands: CellCommands }

export function NotebookCells({ navigation, workspace, files, commands }: Props) {
  const { reading, appMode, active, focus, setActive, setPanel } = navigation
  const { session, state, run } = workspace
  const { doc } = state
  const { add, convert, insertCall, queryTable, duplicate, remove } = commands
  const { askImport, uploadCell } = files
  const links = useMemo(() => indexCells(doc.cells), [doc.cells])
  const drag = useRef<string | undefined>(undefined)
  const [position, setPosition] = useState<number>()
  return (
    <>
      {doc.cells.map((c, i) =>
        appMode && (c.type === 'parameter' || c.type === 'data') ? null : (
          <Fragment key={doc.id + '/' + c.id}>
            <section
              className="group/cell relative min-w-0 rounded-lg focus-visible:outline-ring scroll-my-5 animate-in fade-in duration-200 ease-paper data-[drop=top]:before:-top-4 data-[drop=bottom]:before:-bottom-4 data-drop:before:pointer-events-none data-drop:before:absolute data-drop:before:inset-x-0 data-drop:before:h-0.5 data-drop:before:bg-primary"
              tabIndex={-1}
              id={'cell-' + c.id}
              onFocus={() => setActive(c.id)}
              data-drop={
                position === i
                  ? 'top'
                  : position === doc.cells.length && i === position - 1
                    ? 'bottom'
                    : undefined
              }
              onDragOverCapture={(e) => {
                if (!drag.current) return
                e.preventDefault()
                e.stopPropagation()
                const box = e.currentTarget.getBoundingClientRect()
                setPosition(i + Number(e.clientY > box.top + box.height / 2))
              }}
              onDropCapture={(e) => {
                const id = drag.current
                if (!id) return
                e.preventDefault()
                e.stopPropagation()
                const from = doc.cells.findIndex((x) => x.id === id)
                const box = e.currentTarget.getBoundingClientRect()
                const target = i + Number(e.clientY > box.top + box.height / 2)
                const index = target - Number(from < target)
                drag.current = undefined
                setPosition(undefined)
                if (index !== from) safe(() => session.dispatch({ type: 'move', id, index }))
              }}
            >
              {!reading && (
                <span
                  className="absolute top-1.5 right-full flex h-8 group-has-[[data-note]]/cell:top-0 w-10 cursor-grab items-center justify-center font-mono text-[0.6875rem] text-muted-foreground select-none active:cursor-grabbing data-active:text-primary @max-[720px]:w-4 @max-[545px]:hidden"
                  data-active={active === c.id ? '' : undefined}
                  draggable
                  title="Glisser pour déplacer"
                  aria-hidden="true"
                  onDragStart={(e) => {
                    drag.current = c.id
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-trame-cell', c.id)
                  }}
                  onDragEnd={() => {
                    drag.current = undefined
                    setPosition(undefined)
                  }}
                >
                  <span className="transition-opacity group-hover/cell:opacity-0 @max-[720px]:hidden">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <GripVertical
                    className="absolute opacity-0 transition-opacity group-hover/cell:opacity-100"
                    size={17}
                  />
                </span>
              )}
              <CellView
                key={c.type}
                links={links}
                cell={c}
                onNext={() => add('markdown', i + 1)}
                convert={(type, text) => convert(c, type, text)}
                upload={(csv) => uploadCell(i, c.id, csv)}
                state={state}
                session={session}
                index={i}
                reading={reading}
                autoFocus={focus === c.id}
                run={() => run(c.id)}
                trace={() => setPanel({ type: 'trace', id: c.id })}
                assist={() => setPanel({ type: 'ai', id: c.id })}
                onChart={() => add('chart', i + 1, c)}
                onSql={() => queryTable(c)}
                explore={(id) => setPanel({ type: 'explore', id })}
                useFunction={(name) => insertCall(c, name)}
                replace={() => askImport({ index: i, replace: c.id })}
                duplicate={() => duplicate(c, i + 1)}
                remove={() => remove(c)}
              />
            </section>
            {!reading && i < doc.cells.length - 1 && (
              <div className="group/insert relative flex h-9 items-center justify-center gap-2 before:h-px before:flex-1 before:bg-input before:opacity-0 before:transition-opacity after:h-px after:flex-1 after:bg-input after:opacity-0 after:transition-opacity hover:before:opacity-100 hover:after:opacity-100 focus-within:before:opacity-100 focus-within:after:opacity-100">
                <AddBlock small onPick={(t) => add(t, i + 1)} />
              </div>
            )}
          </Fragment>
        ),
      )}
    </>
  )
}
