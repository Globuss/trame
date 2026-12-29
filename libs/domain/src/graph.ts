import { isQualitySource } from './quality'
import { linkedFormat, linkedLabel, type Cell, type Notebook } from './types'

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

/** La désactivation conserve la structure du graphe et toutes ses validations. */
function visitInOrder(doc: Notebook, targetId: string | undefined, accept: (cell: Cell) => void) {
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
    if (cell.type === 'quality' && cell.dependsOn.length > 1)
      throw new Error('Un contrôle qualité ne peut avoir qu’une seule source.')

    if (cell.bindings?.length) validateFunctions(cell, cells)
    pending.add(cell.id)
    for (const id of cell.dependsOn) {
      const input = lookup(cells, id)
      if (cell.type === 'quality' && !isQualitySource(input))
        throw new Error('Choisissez un tableau comme source du contrôle qualité.')
      if (
        linkedFormat(input) &&
        cell.type !== 'python' &&
        cell.type !== 'quality' &&
        (cell.type !== 'sql' || cell.engine !== 'duckdb')
      )
        throw new Error(
          'Interrogez d’abord le fichier ' +
            linkedLabel(input) +
            ' dans une cellule SQL DuckDB puis utilisez son résultat.',
        )
      if (input.type === 'markdown') {
        throw new Error('Une note Markdown ne fournit pas de données.')
      }
      visit(input)
    }
    pending.delete(cell.id)
    done.add(cell.id)
    accept(cell)
  }

  if (targetId === undefined) doc.cells.forEach(visit)
  else visit(lookup(cells, targetId))
}

/** Traverse the declared inputs first, independently of the visible cell order. */
export function planExecution(doc: Notebook, targetId?: string): string[] {
  const plan: string[] = []
  visitInOrder(doc, targetId, (cell) => {
    if (cell.type !== 'markdown') plan.push(cell.id)
  })
  return plan
}

/** Une cellule désactivée se désigne elle-même. Ses consommateurs héritent de
 * la première cause rencontrée dans l'ordre de leurs entrées déclarées. */
export function disabledSources(doc: Notebook): Map<string, Cell> {
  const causes = new Map<string, Cell>()
  visitInOrder(doc, undefined, (cell) => {
    if (cell.disabled) {
      causes.set(cell.id, cell)
      return
    }
    for (const id of cell.dependsOn) {
      const cause = causes.get(id)
      if (cause) {
        causes.set(cell.id, cause)
        break
      }
    }
  })
  return causes
}

function validateFunctions(cell: Cell, cells: Map<string, Cell>) {
  const spaces = new Map<string, string>()
  const producers = new Map<string, string>()
  for (const binding of cell.bindings!) {
    const producer = lookup(cells, binding.cellId)
    if (!binding.alias.includes('.')) {
      if (producer.type !== 'python')
        throw new Error('La fonction liée doit provenir d’une cellule Python.')
      continue
    }
    if (producer.type !== 'rust') throw new Error('Cette fonction doit provenir d’une cellule Rust.')
    // L’alias reste stable si la cellule d’origine change de nom.
    const space = binding.alias.split('.')[0]
    if (
      (spaces.has(space) && spaces.get(space) !== producer.id) ||
      (producers.has(producer.id) && producers.get(producer.id) !== space)
    )
      throw new Error('Chaque cellule Rust liée doit avoir un nom distinct.')
    spaces.set(space, producer.id)
    producers.set(producer.id, space)
  }
  if (!spaces.size) return
  if (cell.bindings?.some(({ alias }) => spaces.has(alias)))
    throw new Error('Une fonction Python utilise déjà le nom d’un module Rust.')
  for (const id of cell.dependsOn) {
    if (!producers.has(id) && spaces.has(lookup(cells, id).name))
      throw new Error('Une entrée utilise déjà le nom d’une fonction Rust liée.')
  }
}

/** Include the edited cell, then all consumers of its previous result. */
export function affectedCells(
  doc: Pick<Notebook, 'cells'>,
  changedId: string,
  inputs: (cell: Cell) => readonly string[] = (cell) => cell.dependsOn,
): string[] {
  const consumers = new Map<string, string[]>()
  for (const cell of doc.cells) consumers.set(cell.id, [])
  if (!consumers.has(changedId)) throw new Error('Cellule introuvable.')
  for (const cell of doc.cells) {
    for (const input of inputs(cell)) {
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
