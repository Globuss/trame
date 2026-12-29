import { linkedLabel } from '@trame/domain'
import { parseParameter, type Cell, type Notebook } from '@trame/domain'
import type { Output } from './session'
import type { Root, RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { noteReference, readNoteValue, type NoteReference } from './noteValue'
import { tableNumber } from './numbers'
export type Outputs = Record<string, Output>
export function describeValue(value: unknown) {
  if (Array.isArray(value)) return tableNumber(value.length) + (value.length > 1 ? ' lignes' : ' ligne')
  if (value === null || value === undefined) return 'Sans valeur'
  if (typeof value === 'number') return tableNumber(value)
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non'
  if (typeof value === 'object') {
    const n = Object.keys(value).length
    return n + (n === 1 ? ' champ' : ' champs')
  }
  const text = String(value)
  return text.length > 400 ? text.slice(0, 397) + '…' : text
}
function referencedValue(value: unknown, ref: NoteReference) {
  const { row, count, name } = ref
  let column = ref.column
  const automatic = row === undefined && column === undefined
  if (!Array.isArray(value)) return automatic ? describeValue(value) : 'Tableau attendu (' + name + ')'
  if (count) return tableNumber(value.length)
  if (automatic) {
    if (value.length !== 1) return describeValue(value)
    const first = value[0]
    if (!first || typeof first !== 'object' || Array.isArray(first)) return describeValue(value)
    const keys = Object.keys(first)
    if (keys.length !== 1) return describeValue(value)
    column = keys[0]
  }
  if (row === undefined && value.length > 1) return 'Précisez une ligne (' + name + ')'
  const index = row ?? 0
  if (index >= value.length) return 'Ligne ' + (index + 1) + ' introuvable (' + name + ')'
  const item = value[index]
  if (column === undefined) return describeValue(item)
  const field =
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.getOwnPropertyDescriptor(item, column)
      : undefined
  if (!field || !Object.hasOwn(field, 'value')) return 'Colonne introuvable (' + name + ')'
  return describeValue(field.value)
}

export function displayValue(doc: Notebook, results: Outputs, expression: string) {
  const ref = readNoteValue(expression)
  if (!ref) return 'Référence invalide'
  const { name } = ref
  const cell = doc.cells.find((c) => c.name === name && c.type !== 'markdown')
  if (!cell) return 'Cellule « ' + name + ' » introuvable'
  return displayCellValue(cell, results, ref)
}

// Le menu connaît déjà la cellule. Éviter de parcourir le carnet pour chaque option.
export function displayCellValue(
  cell: Cell,
  results: Outputs,
  ref: NoteReference = { name: cell.name },
) {
  const name = cell.name
  if (cell.disabled) return 'Cellule désactivée (' + name + ')'
  if (cell.type === 'parameter') return referencedValue(parseParameter(cell.source).value, ref)
  const out = results[cell.id]
  if (!out || out.stale) return 'Résultat à calculer (' + name + ')'
  if (out.error) return 'Calcul en erreur (' + name + ')'
  const description = referencedValue(out.value, ref)
  if (out.view || cell.view) return description + ' dans l’aperçu de la vue'
  return linkedLabel(cell) ? description + ' dans l’aperçu ' + linkedLabel(cell) : description
}
// Interpolate only parsed text nodes. Results cannot introduce links, HTML or new Markdown.
function visitReferences(root: Root, render: (expression: string, name: string) => string) {
  let remaining = 4096
  function visit(node: Root | RootContent) {
    if (node.type === 'text') {
      node.value = node.value.replace(noteReference, (token, expression, name) =>
        remaining-- > 0 ? render(expression, name) : token,
      )
    } else if ('children' in node) node.children.forEach(visit)
  }
  visit(root)
}
export function interpolate(doc: Notebook, results: Outputs) {
  return () => (root: Root) => {
    const cache = new Map<string, string>()
    visitReferences(root, (expression) => {
      const known = cache.get(expression)
      if (known !== undefined) return known
      const text = displayValue(doc, results, expression)
      cache.set(expression, text)
      return text
    })
  }
}
const parser = unified().use(remarkParse).use(remarkGfm)
export function referencedNames(source: string) {
  const names = new Set<string>()
  if (!source.includes('{{')) return names
  visitReferences(parser.parse(source), (_, name) => {
    names.add(name)
    return name
  })
  return names
}
export function references(doc: Notebook, source: string) {
  const names = referencedNames(source)
  if (!names.size) return []
  return doc.cells.filter((c) => c.type !== 'markdown' && names.has(c.name)).map((c) => c.id)
}
export function buildReplacements(doc: Notebook, needle: string, substitution: string) {
  if (!needle) return []
  let length = 0
  return doc.cells.flatMap((c) => {
    if (['parameter', 'data', 'chart', 'quality'].includes(c.type) || !c.source.includes(needle))
      return []
    const count = c.source.split(needle).length - 1
    length += c.source.length + count * (substitution.length - needle.length)
    if (length > 8 * 1024 * 1024) throw new Error('Résultat trop volumineux.')
    return [{ id: c.id, source: c.source.replaceAll(needle, () => substitution) }]
  })
}
