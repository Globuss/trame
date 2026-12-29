import { readCover, readRevision } from './document'
import { affectedCells } from './graph'
import { linkedFormat, type Cell, type Command, type DomainEvent, type Notebook } from './types'

function position(cells: Cell[], id: string): number {
  const index = cells.findIndex((cell) => cell.id === id)
  if (index === -1) throw new Error('Cellule introuvable.')
  return index
}

function place(cells: Cell[], cell: Cell, index: number): void {
  if (!Number.isInteger(index) || index < 0 || index > cells.length) {
    throw new Error('Position de cellule invalide.')
  }
  cells.splice(index, 0, cell)
}

/** Validate the entire candidate before returning either its new state or its event. */
export function applyCommand(
  doc: Notebook,
  command: Command,
): { notebook: Notebook; event: DomainEvent } {
  const next = { ...doc, cells: [...doc.cells], updatedAt: new Date().toISOString() }
  const event: DomainEvent = {
    type: command.type,
    notebookId: doc.id,
    invalidated: [],
    at: next.updatedAt,
  }
  switch (command.type) {
    case 'rename':
      next.title = command.title
      break
    case 'cover':
      next.cover = readCover(command.cover)
      break
    case 'importCells': {
      if (
        !command.cells.length ||
        command.cells.length > 500 ||
        command.cells.some(
          (cell) => cell.type !== 'markdown' && (cell.type !== 'data' || cell.parquet || cell.delimited),
        )
      )
        throw new Error('Choisissez des tableaux, une note ou une image à importer.')
      if (command.replaceNote) {
        const note = next.cells[command.index]
        if (
          note?.id !== command.replaceNote.id ||
          note.type !== 'markdown' ||
          note.source !== command.replaceNote.source
        )
          throw new Error('La note a changé. Relancez l’import.')
        next.cells.splice(command.index, 1)
      }
      command.cells.forEach((cell, i) => place(next.cells, cell, command.index + i))
      event.cellId = command.cells[0].id
      event.invalidated = command.cells.map((cell) => cell.id)
      break
    }
    case 'insert':
      place(next.cells, command.cell, command.index)
      event.cellId = command.cell.id
      event.invalidated = [command.cell.id]
      break
    case 'convert': {
      const index = position(next.cells, command.id)
      const current = next.cells[index]
      const keepFunctions = command.to === 'typescript' || command.to === 'javascript'
      next.cells[index] = {
        ...current,
        engine: command.engine,
        view: command.view,
        parquet: command.parquet,
        delimited: command.delimited,
        lakeId: linkedFormat(current) === linkedFormat(command) ? current.lakeId : undefined,
        images: command.to === 'markdown' ? current.images : undefined,
        bindings: keepFunctions
          ? current.bindings?.filter((b) => command.dependsOn.includes(b.cellId))
          : undefined,
        name: command.name ?? current.name,
        type: command.to,
        source: command.source,
        dependsOn: keepFunctions
          ? command.dependsOn
          : command.dependsOn.filter((id) => !current.bindings?.some((b) => b.cellId === id)),
      }
      if ((current.type === 'python' || current.type === 'rust') && command.to !== current.type)
        next.cells = next.cells.map((c) =>
          c.bindings?.some((b) => b.cellId === current.id)
            ? {
                ...c,
                dependsOn: c.dependsOn.filter((id) => id !== current.id),
                bindings: c.bindings.filter((b) => b.cellId !== current.id),
              }
            : c,
        )
      event.cellId = current.id
      event.invalidated = affectedCells(doc, current.id)
      break
    }
    case 'replace': {
      const invalidated = new Set<string>()
      for (const { id, source } of command.changes) {
        const index = position(next.cells, id)
        const current = next.cells[index]
        if (['data', 'parameter', 'chart', 'quality'].includes(current.type))
          throw new Error('Modifiez cette cellule depuis ses réglages.')
        next.cells[index] = { ...current, source }
        for (const target of affectedCells(doc, id)) invalidated.add(target)
      }
      event.invalidated = [...invalidated]
      break
    }
    case 'update': {
      const index = position(next.cells, command.id)
      const cell = next.cells[index]
      const { patch } = command
      if (
        Object.keys(patch).some(
          (key) =>
            ![
              'source',
              'name',
              'dependsOn',
              'bindings',
              'engine',
              'view',
              'images',
              'disabled',
              'lakeId',
            ].includes(key),
        )
      ) {
        throw new Error('Ce champ de cellule ne peut pas être modifié.')
      }
      next.cells[index] = { ...cell, ...patch }
      if (patch.dependsOn && !patch.bindings && cell.bindings)
        next.cells[index].bindings = cell.bindings.filter((b) => patch.dependsOn!.includes(b.cellId))
      event.cellId = command.id
      event.invalidated = affectedCells(doc, command.id)
      break
    }
    case 'remove': {
      // Capture the descendants before unlinking their input.
      event.cellId = command.id
      event.invalidated = affectedCells(doc, command.id)
      next.cells = next.cells
        .filter((cell) => cell.id !== command.id)
        .map((cell) => ({
          ...cell,
          dependsOn: cell.dependsOn.filter((id) => id !== command.id),
          bindings: cell.bindings?.filter((b) => b.cellId !== command.id),
        }))
      break
    }
    case 'move': {
      const [cell] = next.cells.splice(position(next.cells, command.id), 1)
      place(next.cells, cell, command.index)
      event.cellId = command.id
      break
    }
    default:
      throw new Error('Commande inconnue.')
  }
  const notebook = readRevision(next)
  return { notebook, event }
}
