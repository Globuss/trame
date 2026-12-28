import { useState } from 'react'
import type { Cell, CellType } from '@trame/domain'
import type { Session } from '@/lib/session'
import { cellCommands } from './commands'

type DocState = ReturnType<Session['snapshot']>
// Un seul parcours du graphe par révision du document pour toutes les cellules.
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

export type CellViewProps = {
  links: ReturnType<typeof indexCells>
  cell: Cell
  index: number
  state: DocState
  session: Session
  convert: (type: CellType, source: string) => void
  onNext: () => void
  upload: (csv?: string) => void
  reading: boolean
  autoFocus: boolean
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
  state,
  session,
  reading,
  autoFocus,
  links,
  ...callbacks
}: CellViewProps) {
  const { doc, results, running } = state
  const out = results[cell.id]
  const [settings, showSettings] = useState(cell.type === 'parameter' && autoFocus && !reading)
  const [collapsed, collapse] = useState(false)
  const [editing, edit] = useState(cell.type === 'markdown' && !cell.source)
  const hasData = !!cell.source.trim() || session.hasFile(cell.id)
  const executing = running === cell.id
  const consumers = links.consumers.get(cell.id) ?? []
  const inputs = cell.dependsOn
    .map((id) => links.names.get(id))
    .filter(Boolean)
    .join(', ')

  return {
    cell,
    index,
    doc,
    results,
    out,
    running,
    reading,
    autoFocus,
    editing,
    collapsed,
    settings,
    hasData,
    executing,
    inputs,
    consumers,
    isolated: !!state.environment,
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
