import type { Cell, Notebook } from '@trame/domain'
import type { Output } from '@/lib/session'
import { types } from '@/lib/templates'
import type { LinkedSymbol, ReferenceRange } from './referenceRanges'

export type ReferenceContext = {
  cell: Cell
  doc: Notebook
  outputs?: Record<string, Output>
  onJump?: (id: string) => void
}

// Une fonction et une valeur de la même cellule ne sont jamais injectées ensemble.
// Une note peut citer une valeur sans créer de dépendance de calcul.
const noteSymbols = new WeakMap<Cell[], LinkedSymbol[]>()
export function linkedSymbols(cell: Cell, cells: Cell[]): LinkedSymbol[] {
  if (cell.type === 'markdown') {
    let symbols = noteSymbols.get(cells)
    if (!symbols) {
      symbols = cells
        .filter((c) => c.type !== 'markdown')
        .map((c) => ({ token: c.name, cellId: c.id, kind: 'value' }))
      noteSymbols.set(cells, symbols)
    }
    return symbols
  }
  if (!cell.dependsOn.length) return []
  const functions = new Set(cell.bindings?.map((b) => b.cellId))
  const inputs = new Set(cell.dependsOn)
  const symbols: LinkedSymbol[] = []
  for (const c of cells) {
    if (inputs.has(c.id) && !functions.has(c.id))
      symbols.push({ token: c.name, cellId: c.id, kind: 'value' })
  }
  for (const fn of cell.bindings ?? [])
    symbols.push({ token: fn.alias, cellId: fn.cellId, kind: 'function' })
  return symbols
}

export function referenceInfo(
  { cell, doc, outputs }: ReferenceContext,
  { symbol, revision }: ReferenceRange,
) {
  const index = doc.cells.findIndex((c) => c.id === symbol.cellId)
  const source = doc.cells[index]
  if (!source) return
  const output = outputs?.[symbol.cellId]
  const binding = cell.bindings?.find((b) => b.cellId === source.id && b.alias === symbol.token)
  const fn = binding && output?.functions?.find((f) => f.name === binding.name)
  const kind = symbol.kind === 'function' ? 'Fonction' : 'Valeur'
  const version = () => {
    if (revision !== undefined) return 'version choisie v' + revision
    if (source.disabled) return 'désactivée'
    if (output?.error) return 'calcul en erreur'
    if (output?.stale) return 'à relancer'
    if (source.view || output?.view) return 'vue DuckDB'
    if (binding && output && !fn) return 'fonction indisponible'
    if (output?.revision) return 'v' + output.revision
    if (!output && source.type !== 'parameter') return 'non calculée'
  }
  return {
    kind,
    name: binding?.name ?? source.name,
    origin:
      'Cellule ' +
      (index + 1) +
      (binding ? ' « ' + source.name + ' »' : '') +
      ' (' +
      types[source.type] +
      ')',
    version: version(),
    signature: output?.stale || output?.error ? undefined : fn?.signature,
  }
}
