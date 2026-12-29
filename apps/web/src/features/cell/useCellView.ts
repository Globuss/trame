import { useRef, useState } from 'react'
import { useSourceFormat } from '@/format/useSourceFormat'
import type { Cell, CellType, Notebook } from '@trame/domain'
import type { Output, Session } from '@/lib/session'
import { cellCommands } from './commands'
import { useCellSettings } from './useCellSettings'

// Un seul parcours du graphe pour toutes les cellules.
export function indexCells(cells: readonly Cell[]) {
  const byId = new Map(cells.map((cell) => [cell.id, cell]))
  const consumers = new Map<string, Cell[]>()
  for (const cell of cells) {
    for (const input of cell.dependsOn) {
      const linked = consumers.get(input)
      if (linked) linked.push(cell)
      else consumers.set(input, [cell])
    }
  }
  return { byId, consumers }
}

export type CellViewInput = {
  links: ReturnType<typeof indexCells>
  cell: Cell
  blockedBy?: string
  index: number
  doc: Notebook
  results: Record<string, Output>
  execution: 'idle' | 'running' | 'waiting'
  isolated: boolean
  session: Session
  reading: boolean
  application?: boolean
  autoFocus: boolean
}

export type CellViewProps = CellViewInput & {
  jump: (id: string) => void
  convert: (type: CellType, source: string) => void
  onNext: () => void
  upload: (csv?: string) => void
  run: () => void
  refreshLinked: () => void
  trace: () => void
  assist: () => void
  duplicate: () => void
  remove: () => void
  replace: () => void
  onChart: () => void
  onQuality?: () => void
  inspectQuality?: () => void
  onSql: () => void
  copyRows: (name: string, rows: Record<string, unknown>[]) => void
  explore: (id: string) => void
  insertCall: (name: string) => void
  showMode?: () => void
}

export function useCellView({
  cell,
  blockedBy,
  index,
  doc,
  results,
  execution,
  isolated,
  session,
  reading,
  application = false,
  autoFocus,
  links,
  ...callbacks
}: CellViewProps) {
  const blocker = cell.disabled ? cell : blockedBy ? links.byId.get(blockedBy) : undefined
  const out = blocker ? undefined : results[cell.id]
  const settings = useCellSettings(cell.type === 'parameter' && autoFocus, reading)
  const [collapsed, collapse] = useState(false)
  const [editing, edit] = useState(cell.type === 'markdown' && !cell.source)
  const applyFormat = useRef<((text: string) => void) | null>(null)
  const formatting = useSourceFormat(
    cell,
    reading || collapsed || execution !== 'idle' || (cell.type === 'data' && !editing),
    (text) => applyFormat.current?.(text),
  )
  const hasData = !!cell.lakeId || !!cell.source.trim() || session.hasFile(cell.id)
  const executing = execution === 'running'
  const consumers = links.consumers.get(cell.id) ?? []
  const inputs = cell.dependsOn
    .map((id) => links.byId.get(id)?.name)
    .filter(Boolean)
    .join(', ')

  return {
    cell,
    session,
    index,
    doc,
    results,
    out,
    blocker,
    running: execution !== 'idle',
    reading,
    application,
    autoFocus,
    editing,
    collapsed,
    settings,
    formatting,
    applyFormat,
    hasData,
    executing,
    inputs,
    consumers,
    links,
    isolated,
    ready: out && !out.error && !out.stale,
    actions: {
      ...callbacks,
      ...cellCommands(cell, index, session, !!blocker),
      toggleCollapse: () => collapse(!collapsed),
      startEditing: () => edit(true),
      finishEditing: () => edit(false),
      toggleDataEditor() {
        if (editing && !blocker) callbacks.run()
        edit(!editing)
      },
      next() {
        if (cell.type === 'markdown') edit(false)
        callbacks.onNext()
      },
    },
  }
}

export type CellViewState = ReturnType<typeof useCellView>
