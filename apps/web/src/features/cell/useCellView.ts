import { useState } from 'react'
import type { Cell, CellType, Notebook } from '@trame/domain'
import type { Output, Session } from '@/lib/session'
import { cellCommands } from './commands'

// Un seul parcours du graphe pour toutes les cellules.
export function indexCells(cells: readonly Cell[]) {
  const names = new Map(cells.map((cell) => [cell.id, cell.name]))
  const consumers = new Map<string, Cell[]>()
  for (const cell of cells) {
    for (const input of cell.dependsOn) {
      const linked = consumers.get(input)
      if (linked) linked.push(cell)
      else consumers.set(input, [cell])
    }
  }
  return { names, consumers }
}

export type CellViewInput = {
  links: ReturnType<typeof indexCells>
  cell: Cell
  index: number
  doc: Notebook
  results: Record<string, Output>
  execution: 'idle' | 'running' | 'waiting'
  isolated: boolean
  session: Session
  reading: boolean
  autoFocus: boolean
}

export type CellViewProps = CellViewInput & {
  convert: (type: CellType, source: string) => void
  onNext: () => void
  upload: (csv?: string) => void
  run: () => void
  trace: () => void
  assist: () => void
  duplicate: () => void
  remove: () => void
  replace: () => void
  onChart: () => void
  onSql: () => void
  explore: (id: string) => void
  useFunction: (name: string) => void
}

export function useCellView({
  cell,
  index,
  doc,
  results,
  execution,
  isolated,
  session,
  reading,
  autoFocus,
  links,
  ...callbacks
}: CellViewProps) {
  const out = results[cell.id]
  const [settings, showSettings] = useState(cell.type === 'parameter' && autoFocus && !reading)
  const [collapsed, collapse] = useState(false)
  const [editing, edit] = useState(cell.type === 'markdown' && !cell.source)
  const hasData = !!cell.source.trim() || session.hasFile(cell.id)
  const executing = execution === 'running'
  const consumers = links.consumers.get(cell.id) ?? []
  const inputs = cell.dependsOn
    .map((id) => links.names.get(id))
    .filter(Boolean)
    .join(', ')

  return {
    cell,
    session,
    index,
    doc,
    results,
    out,
    running: execution !== 'idle',
    reading,
    autoFocus,
    editing,
    collapsed,
    settings,
    hasData,
    executing,
    inputs,
    consumers,
    isolated,
    ready: out && !out.error && !out.stale,
    actions: {
      ...callbacks,
      ...cellCommands(cell, index, session),
      configure: () => showSettings(true),
      closeSettings: () => showSettings(false),
      toggleCollapse: () => collapse(!collapsed),
      startEditing: () => edit(true),
      finishEditing: () => edit(false),
      toggleDataEditor() {
        if (editing) callbacks.run()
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
