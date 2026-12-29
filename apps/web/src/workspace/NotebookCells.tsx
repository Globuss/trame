import { memo, useMemo, useRef, useState, useLayoutEffect, type RefObject } from 'react'
import { GripVertical } from 'lucide-react'
import { CellView } from '@/features/CellView'
import type { CellViewInput } from '@/features/cell/useCellView'
import { createCellContext } from './cellContext'
import { AddBlock } from '@/features/Common'
import type { CellCommands } from './cellCommands'
import { safe } from './errors'
import type { FileImport } from './useFileImport'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

type Props = { navigation: Navigation; workspace: Workspace; files: FileImport; commands: CellCommands }

export function NotebookCells(props: Props) {
  const { reading, appMode, active, focus, renaming } = props.navigation
  const { session, state, blocks } = props.workspace
  const { doc, results, environment, running } = state
  const [selectContext] = useState(createCellContext)
  const { doc: graph, links, visibleResults } = useMemo(() => selectContext(doc), [selectContext, doc])
  // Des actions à jour même si la ligne n’a pas été redessinée depuis un import.
  const latest = useRef(props)
  useLayoutEffect(() => {
    latest.current = props
  }, [props])
  const drag = useRef<string | undefined>(undefined)
  const [position, setPosition] = useState<number>()
  return doc.cells.map((c, i) => {
    // Actualiser également les entrées masquées lors d'un effacement en mode Application.
    const outputs = visibleResults(c, results, active === c.id)
    const blockedBy = blocks.get(c.id)?.id
    if (reading && blockedBy) return null
    if (appMode && (c.type === 'parameter' || c.type === 'data')) return null
    return (
      <NotebookRow
        key={doc.id + '/' + c.id}
        latest={latest}
        cell={c}
        blockedBy={blockedBy}
        index={i}
        links={links}
        doc={graph}
        results={outputs}
        execution={running === c.id ? 'running' : running ? 'waiting' : 'idle'}
        isolated={!!environment}
        session={session}
        active={active === c.id}
        reading={reading}
        application={appMode}
        autoFocus={!renaming && focus === c.id}
        drag={drag}
        setPosition={setPosition}
        drop={
          position === i
            ? 'top'
            : position === doc.cells.length && i === position - 1
              ? 'bottom'
              : undefined
        }
      />
    )
  })
}

type RowProps = CellViewInput & {
  latest: RefObject<Props>
  active: boolean
  drag: RefObject<string | undefined>
  setPosition: (position?: number) => void
  drop?: 'top' | 'bottom'
}

const NotebookRow = memo(function NotebookRow({
  latest,
  active,
  drag,
  setPosition,
  drop,
  ...view
}: RowProps) {
  const { doc, reading, cell: c, session, index: i } = view
  return (
    <>
      <section
        className="group/cell relative min-w-0 rounded-lg focus-visible:outline-ring scroll-my-5 animate-in fade-in duration-200 ease-paper data-[drop=top]:before:-top-4 data-[drop=bottom]:before:-bottom-4 data-drop:before:pointer-events-none data-drop:before:absolute data-drop:before:inset-x-0 data-drop:before:h-0.5 data-drop:before:bg-primary"
        tabIndex={-1}
        id={'cell-' + c.id}
        onFocus={() => latest.current.navigation.setActive(c.id)}
        data-drop={drop}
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
            className="absolute top-1.5 right-full flex h-8 group-has-[[data-note]]/cell:top-0 w-10 cursor-grab items-center justify-center font-mono text-[0.6875rem] text-muted-foreground select-none active:cursor-grabbing opacity-0 transition-opacity duration-150 ease-paper group-hover/cell:opacity-100 group-focus-within/cell:opacity-100 data-active:text-primary @max-[720px]:w-4 @max-[545px]:hidden"
            data-active={active ? '' : undefined}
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
          {...view}
          jump={latest.current.navigation.jump}
          onNext={() => latest.current.commands.add('markdown', i + 1)}
          convert={(type, text) => latest.current.commands.convert(c, type, text)}
          upload={(csv) => latest.current.files.uploadCell(i, c.id, csv)}
          run={() => latest.current.workspace.run(c.id)}
          refreshLinked={() => latest.current.workspace.run(c.id, true)}
          trace={() => latest.current.navigation.setPanel({ type: 'trace', id: c.id })}
          assist={() => latest.current.navigation.setPanel({ type: 'ai', id: c.id })}
          onQuality={() => latest.current.commands.add('quality', i + 1, c)}
          onChart={() => latest.current.commands.add('chart', i + 1, c)}
          onSql={() => latest.current.commands.queryTable(c)}
          inspectQuality={() => latest.current.commands.inspectQuality(c, i + 1)}
          copyRows={(name, rows) => latest.current.commands.copyRows(name, rows)}
          explore={(id) => latest.current.navigation.setPanel({ type: 'explore', id })}
          insertCall={(name) => latest.current.commands.insertCall(c, name)}
          showMode={() => latest.current.navigation.setPanel({ type: 'engine' })}
          replace={() => latest.current.files.askImport({ index: i, replace: c.id })}
          duplicate={() => latest.current.commands.duplicate(c, i + 1)}
          remove={() => latest.current.commands.remove(c)}
        />
      </section>
      {!reading && i < doc.cells.length - 1 && (
        <div className="group/insert relative flex h-7 items-center justify-center gap-2 before:h-px before:flex-1 before:bg-input before:opacity-0 before:transition-opacity after:h-px after:flex-1 after:bg-input after:opacity-0 after:transition-opacity hover:before:opacity-100 hover:after:opacity-100 focus-within:before:opacity-100 focus-within:after:opacity-100">
          <AddBlock small onPick={(t) => latest.current.commands.add(t, i + 1)} />
        </div>
      )}
    </>
  )
})
