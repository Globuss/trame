import { syntaxTree } from '@codemirror/language'
import type { EditorState, TransactionSpec } from '@codemirror/state'
import { noteReference } from '@/lib/noteValue'

export type NoteFormat = 'bold' | 'italic' | 'heading' | 'subheading' | 'bullets' | 'numbered' | 'quote'
type Block = Exclude<NoteFormat, 'bold' | 'italic'>

function enclosing(state: EditorState, name: string) {
  const { from, to } = state.selection.main
  let node = syntaxTree(state).resolveInner(from, 1)
  while (node.parent) {
    if (node.name === name && node.to >= to) return node
    node = node.parent
  }
  return null
}

function blockPrefix(text: string) {
  const [, indent, marker = ''] = /^([ \t]*)(#{1,6}[ \t]+|[-+*][ \t]+|\d+[.)][ \t]+|>[ \t]?)?/.exec(
    text,
  )!
  const kind: Block | undefined = marker.startsWith('>')
    ? 'quote'
    : marker.trim() === '#'
      ? 'heading'
      : marker.trim() === '##'
        ? 'subheading'
        : /^\d/.test(marker)
          ? 'numbered'
          : /^[-+*]/.test(marker)
            ? 'bullets'
            : undefined
  return { indent, marker, kind }
}

export function activeFormats(state: EditorState): NoteFormat[] {
  const active: NoteFormat[] = []
  if (enclosing(state, 'StrongEmphasis')) active.push('bold')
  if (enclosing(state, 'Emphasis')) active.push('italic')
  const { kind } = blockPrefix(state.doc.lineAt(state.selection.main.from).text)
  if (kind) active.push(kind)
  return active
}

function inlineRange(state: EditorState) {
  const selection = state.selection.main
  if (!selection.empty) return selection
  const pos = selection.head
  // Traiter une référence dynamique comme un mot complet, accolades incluses.
  const start = Math.max(0, pos - 1650)
  for (const match of state.sliceDoc(start, pos + 1650).matchAll(noteReference)) {
    const from = start + match.index
    const to = from + match[0].length
    if (from <= pos && pos <= to) return { from, to }
  }
  return state.wordAt(pos) ?? selection
}

function emphasis(state: EditorState, bold: boolean): TransactionSpec {
  const node = enclosing(state, bold ? 'StrongEmphasis' : 'Emphasis')
  const mark = bold ? '**' : '*'
  if (node) {
    const changes = state.changes([
      { from: node.from, to: node.from + mark.length },
      { from: node.to - mark.length, to: node.to },
    ])
    return { changes, selection: state.selection.map(changes) }
  }
  const range = inlineRange(state)
  const selected = state.sliceDoc(range.from, range.to)
  const text = selected.trim()
  const from = range.from + (text ? selected.indexOf(text) : 0)
  const to = from + (text ? text.length : selected.length)
  const content = text || 'Texte'
  const anchor = from + mark.length
  return {
    changes: { from, to, insert: mark + content + mark },
    selection: { anchor, head: anchor + content.length },
  }
}

function block(state: EditorState, format: Block): TransactionSpec {
  const { from, to, empty } = state.selection.main
  const first = state.doc.lineAt(from).number
  // Une sélection qui s'arrête au début de la ligne suivante exclut cette ligne.
  const last = state.doc.lineAt(empty ? to : to - 1).number
  const lines = []
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n)
    if (first !== last && !line.text.trim()) continue
    const { indent, marker, kind } = blockPrefix(line.text)
    lines.push({ start: line.from + indent.length, marker, kind })
  }
  const remove = lines.every((line) => line.kind === format)
  const edits = lines.map(({ start, marker, kind }, index) => {
    const prefix = {
      heading: '# ',
      subheading: '## ',
      bullets: '- ',
      numbered: index + 1 + '. ',
      quote: '> ',
    }[format]
    const keep = format === 'quote' && kind !== 'quote'
    return { from: start, to: start + (keep ? 0 : marker.length), insert: remove ? '' : prefix }
  })
  const changes = state.changes(edits)
  const { anchor, head } = state.selection.main
  return { changes, selection: { anchor: changes.mapPos(anchor, 1), head: changes.mapPos(head, 1) } }
}

export function formatNote(state: EditorState, format: NoteFormat): TransactionSpec {
  const change =
    format === 'bold' || format === 'italic' ? emphasis(state, format === 'bold') : block(state, format)
  return { ...change, userEvent: 'input.format', scrollIntoView: true }
}

export function insertValue(state: EditorState, name: string): TransactionSpec {
  return {
    ...state.replaceSelection('{{' + name + '}}'),
    userEvent: 'input.value',
    scrollIntoView: true,
  }
}

export function readLink(state: EditorState) {
  const existing = enclosing(state, 'Link')
  const url = existing?.getChild('URL')
  const end = existing?.getChildren('LinkMark')[1]
  if (existing && url && end) {
    return {
      from: existing.from,
      to: existing.to,
      label: state.sliceDoc(existing.from + 1, end.from).replace(/\\([\\[\]])/g, '$1'),
      address: state.sliceDoc(url.from, url.to),
    }
  }
  const { from, to } = inlineRange(state)
  return { from, to, label: state.sliceDoc(from, to), address: '' }
}

export function editLink(
  range: ReturnType<typeof readLink>,
  label: string,
  address: string | null,
): TransactionSpec {
  let insert = label.trim()
  if (!insert) throw new Error('Indiquez le texte du lien.')
  if (address !== null) {
    const raw = address.trim()
    let url: URL
    try {
      url = new URL(raw)
      if (!/^https?:\/\//i.test(raw)) throw new Error()
    } catch {
      throw new Error('Saisissez une adresse commençant par https:// ou http://.')
    }
    const href = url.href.replaceAll('(', '%28').replaceAll(')', '%29')
    const text = insert.replace(/[\\[\]]/g, '\\$&')
    insert = '[' + text + '](' + href + ')'
  }
  return {
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor: range.from + insert.length },
    userEvent: 'input.link',
    scrollIntoView: true,
  }
}
