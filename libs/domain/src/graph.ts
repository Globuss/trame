import type { Cell, Notebook } from './types'

function indexCells(doc: Notebook): Map<string, Cell> {
  const cells = new Map<string, Cell>()
  for (const cell of doc.cells) {
    if (cells.has(cell.id)) throw new Error('Deux cellules portent le même identifiant.')
    cells.set(cell.id, cell)
  }
  return cells
}

function lookup(cells: Map<string, Cell>, id: string): Cell {
  const cell = cells.get(id)
  if (!cell) throw new Error('Cellule ou dépendance introuvable.')
  return cell
}

/** Traverse the declared inputs first, independently of the visible cell order. */
export function planExecution(doc: Notebook, targetId?: string): string[] {
  const cells = indexCells(doc)
  const pending = new Set<string>()
  const done = new Set<string>()

  function visit(cell: Cell): void {
    if (done.has(cell.id)) return
    if (pending.has(cell.id)) throw new Error('Cycle dans les dépendances du carnet.')
    if (cell.type === 'markdown' && cell.dependsOn.length) {
      throw new Error('Une note Markdown ne peut pas avoir de dépendances.')
    }
    if (cell.type === 'data' && cell.dependsOn.length) {
      throw new Error('Une cellule de données ne peut pas avoir de dépendances.')
    }
    if (cell.type === 'parameter' && cell.dependsOn.length)
      throw new Error('Un paramètre ne peut pas avoir de dépendances.')
    if (cell.type === 'chart' && cell.dependsOn.length > 1) {
      throw new Error('Un graphique ne peut avoir qu’une seule source.')
    }

    for (const binding of cell.bindings ?? []) {
      if (lookup(cells, binding.cellId).type !== 'python')
        throw new Error('La fonction liée doit provenir d’une cellule Python.')
    }
    pending.add(cell.id)
    for (const id of cell.dependsOn) {
      const input = lookup(cells, id)
      if (input.parquet && cell.type !== 'python' && (cell.type !== 'sql' || cell.engine !== 'duckdb'))
        throw new Error(
          'Interrogez d’abord le fichier Parquet dans une cellule SQL DuckDB puis utilisez son résultat.',
        )
      if (input.type === 'markdown') {
        throw new Error('Une note Markdown ne fournit pas de données.')
      }
      visit(input)
    }
    pending.delete(cell.id)
    if (cell.type !== 'markdown') done.add(cell.id)
  }

  if (targetId === undefined) doc.cells.forEach(visit)
  else visit(lookup(cells, targetId))
  return [...done]
}

/** Include the edited cell, then all consumers of its previous result. */
export function affectedCells(doc: Notebook, changedId: string): string[] {
  const consumers = new Map<string, string[]>()
  for (const cell of doc.cells) consumers.set(cell.id, [])
  if (!consumers.has(changedId)) throw new Error('Cellule introuvable.')
  for (const cell of doc.cells) {
    for (const input of cell.dependsOn) {
      const children = consumers.get(input)
      if (!children) throw new Error('Dépendance introuvable.')
      children.push(cell.id)
    }
  }
  const affected = new Set([changedId])
  // Set iteration visits each newly added descendant once, including diamond joins.
  for (const id of affected) {
    for (const child of consumers.get(id) ?? []) affected.add(child)
  }
  return [...affected]
}
