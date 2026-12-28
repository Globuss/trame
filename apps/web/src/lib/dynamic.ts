import { parseParameter, type Notebook } from '@trame/domain'
import type { Output } from './session'
import type { Root, RootContent } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
export type Outputs = Record<string, Output>
const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 })
export function describeValue(value: unknown) {
  if (Array.isArray(value))
    return number.format(value.length) + (value.length > 1 ? ' lignes' : ' ligne')
  if (value === null || value === undefined) return 'Sans valeur'
  if (typeof value === 'number') return number.format(value)
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non'
  if (typeof value === 'object') {
    const n = Object.keys(value).length
    return n + (n === 1 ? ' champ' : ' champs')
  }
  const text = String(value)
  return text.length > 400 ? text.slice(0, 397) + '…' : text
}
export function displayValue(doc: Notebook, results: Outputs, name: string) {
  const cell = doc.cells.find((c) => c.name === name && c.type !== 'markdown')
  if (!cell) return 'Cellule « ' + name + ' » introuvable'
  if (cell.type === 'parameter') return describeValue(parseParameter(cell.source).value)
  const out = results[cell.id]
  if (!out || out.stale) return 'Résultat à calculer (' + name + ')'
  if (out.error) return 'Calcul en erreur (' + name + ')'
  if (cell.parquet) return describeValue(out.value) + ' dans l’aperçu Parquet'
  return describeValue(out.value)
}
// Interpolate only parsed text nodes. Results cannot introduce links, HTML or new Markdown.
function visitReferences(root: Root, render: (name: string) => string) {
  let remaining = 4096
  function visit(node: Root | RootContent) {
    if (node.type === 'text') {
      node.value = node.value.replace(/\{\{\s*([a-z][a-z0-9_]{0,63})\s*\}\}/g, (token, name) =>
        remaining-- > 0 ? render(name) : token,
      )
    } else if ('children' in node) node.children.forEach(visit)
  }
  visit(root)
}
export function interpolate(doc: Notebook, results: Outputs) {
  return () => (root: Root) => visitReferences(root, (name) => displayValue(doc, results, name))
}
const parser = unified().use(remarkParse).use(remarkGfm)
export function references(doc: Notebook, source: string) {
  if (!source.includes('{{')) return []
  const names = new Set<string>()
  visitReferences(parser.parse(source), (name) => {
    names.add(name)
    return name
  })
  return doc.cells.filter((c) => c.type !== 'markdown' && names.has(c.name)).map((c) => c.id)
}
export function buildReplacements(doc: Notebook, needle: string, substitution: string) {
  if (!needle) return []
  let length = 0
  return doc.cells.flatMap((c) => {
    if (['parameter', 'data', 'chart'].includes(c.type) || !c.source.includes(needle)) return []
    const count = c.source.split(needle).length - 1
    length += c.source.length + count * (substitution.length - needle.length)
    if (length > 8 * 1024 * 1024) throw new Error('Résultat trop volumineux.')
    return [{ id: c.id, source: c.source.replaceAll(needle, () => substitution) }]
  })
}
