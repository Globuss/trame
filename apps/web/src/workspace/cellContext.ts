import { linkedFormat } from '@trame/domain'
import type { Cell, Notebook } from '@trame/domain'
import type { Outputs } from '@/lib/dynamic'
import { indexCells } from '@/features/cell/useCellView'

// Chaque éditeur reçoit sa propre source. Les autres cellules n'ont besoin
// que du graphe et des paramètres cités par les notes.
function contextSource(cell: Cell) {
  return cell.type === 'parameter' ? cell.source : ''
}

function matches(item: Cell, current: Cell) {
  return (
    item.id === current.id &&
    item.type === current.type &&
    item.name === current.name &&
    item.engine === current.engine &&
    item.view === current.view &&
    item.lakeId === current.lakeId &&
    linkedFormat(item) === linkedFormat(current) &&
    item.disabled === current.disabled &&
    item.source === contextSource(current) &&
    item.dependsOn.length === current.dependsOn.length &&
    item.dependsOn.every((id, i) => id === current.dependsOn[i])
  )
}

function project(doc: Notebook) {
  const cells = doc.cells.map((cell) => ({
    ...cell,
    bindings: undefined, // Les fonctions liées sont propres à la cellule active.
    images: undefined,
    source: contextSource(cell),
  }))
  // La saisie active propose toutes les références et les notes peuvent citer
  // des valeurs hors graphe. Les autres lignes ne lisent que leurs entrées et
  // leur résultat. Une modification du graphe recrée aussi cet index.
  const byCell = new Map<string, Outputs>()
  function visibleResults(cell: Cell, results: Outputs, active: boolean): Outputs {
    if (active || (cell.type === 'markdown' && /[{&]/.test(cell.source))) {
      byCell.delete(cell.id)
      return results
    }
    const previous = byCell.get(cell.id)
    if (
      previous &&
      previous[cell.id] === results[cell.id] &&
      cell.dependsOn.every((id) => previous[id] === results[id])
    )
      return previous
    const next: Outputs = {}
    if (results[cell.id]) next[cell.id] = results[cell.id]
    for (const id of cell.dependsOn) if (results[id]) next[id] = results[id]
    byCell.set(cell.id, next)
    return next
  }
  return { doc: { ...doc, cells }, links: indexCells(cells), visibleResults }
}

// Un seul contexte par carnet monté, partagé par toutes les lignes.
export function createCellContext() {
  let previous: ReturnType<typeof project> | undefined
  return (doc: Notebook) => {
    if (
      !previous ||
      previous.doc.id !== doc.id ||
      previous.doc.title !== doc.title ||
      previous.doc.cells.length !== doc.cells.length ||
      !previous.doc.cells.every((cell, i) => matches(cell, doc.cells[i]))
    ) {
      previous = project(doc)
    }
    return previous
  }
}
