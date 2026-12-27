import CodeMirror from '@uiw/react-codemirror'
import { python } from '@codemirror/lang-python'
import { sql, SQLite } from '@codemirror/lang-sql'
import { javascript } from '@codemirror/lang-javascript'
import { markdown } from '@codemirror/lang-markdown'
import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  ifNotIn,
  insertCompletionText,
  pickedCompletion,
  type Completion,
  type CompletionContext,
  type CompletionSource,
} from '@codemirror/autocomplete'
import { EditorState, Prec } from '@codemirror/state'
import { EditorView, keymap, tooltips } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, Table2, X } from 'lucide-react'
import type { Cell, CellType, Notebook } from '@trame/domain'
import {
  detectContent,
  functionAliases,
  matchingCommands,
  referenceCandidates,
  referenceText,
  sqlIdentifier,
  tableColumns,
} from '../lib/detection'
import type { Output } from '../lib/session'
import { types } from '../lib/templates'
import './editor.css'

const theme = EditorView.theme({
  '&': { background: 'transparent', color: '#223b38', fontSize: '13px' },
  '.cm-content': { padding: '11px 6px', caretColor: '#116d55' },
  '.cm-gutters': {
    background: 'transparent',
    borderRight: '0',
    color: '#939d97',
    padding: '0 4px 0 7px',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '18px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground': { background: '#d9ece4' },
})
const syntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.link, t.url], color: '#166452', textDecoration: 'none' },
    { tag: [t.keyword, t.controlKeyword, t.operatorKeyword], color: '#8051aa', fontWeight: '550' },
    { tag: [t.string, t.special(t.string)], color: '#14705d' },
    { tag: [t.number, t.bool, t.null], color: '#bb542e' },
    { tag: [t.comment], color: '#637771', fontStyle: 'italic' },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.name), t.typeName],
      color: '#245d9b',
    },
    { tag: [t.heading, t.strong], fontWeight: 'bold', color: '#126153' },
  ]),
)
const langs = {
  sql: sql({ dialect: SQLite, upperCaseKeywords: true }),
  javascript: javascript(),
  typescript: javascript({ typescript: true }),
  python: python(),
  markdown: markdown(),
  data: javascript(),
  chart: javascript(),
  parameter: javascript(),
}

type Props = {
  cell: Cell
  doc: Notebook
  outputs?: Record<string, Output>
  onChange: (source: string) => void
  onRun: () => void
  onNext: () => void
  onConvert: (type: CellType, source: string) => void
  onCommand: (command: 'ai' | 'upload' | 'paste', text?: string) => void
  onReference: (id: string, functionName?: string, alias?: string) => void
  autoDetect: boolean
  autoFocus?: boolean
}

function commandPrefix(ctx: CompletionContext) {
  return ctx.pos <= 12 && /^\/[a-z]*$/i.test(ctx.state.sliceDoc(0, ctx.pos))
}

function referencePrefix(ctx: CompletionContext) {
  const match = ctx.matchBefore(/(?:^|[^\p{L}\p{N}_@])@[a-z\d_]*$/iu)
  if (!match) return null
  const offset = match.text.indexOf('@')
  return { from: match.from + offset, query: match.text.slice(offset + 1).toLowerCase() }
}

type Current = () => Props

function revision(output?: Output) {
  return output?.revision === undefined ? '' : ' · v' + output.revision
}

function referenceOption(current: Current, target: Cell, explicit: boolean): Completion {
  const { cell } = current()
  return {
    label: (explicit ? '@' : '') + target.name,
    detail: types[target.type] + revision(current().outputs?.[target.id]),
    type: 'variable',
    boost: 15,
    apply(view, completion, from, to) {
      view.dispatch({
        ...insertCompletionText(view.state, referenceText(cell.type, target), from, to),
        annotations: pickedCompletion.of(completion),
      })
      if (cell.type !== 'markdown') current().onReference(target.id)
    },
  }
}

function pythonFunctions(current: Current, query: string, explicit: boolean): Completion[] {
  const { cell, doc, outputs } = current()
  if (!outputs || (cell.type !== 'javascript' && cell.type !== 'typescript')) return []
  const options: Completion[] = []
  const resolveName = functionAliases(doc, cell)
  const prefix = explicit ? '@' : ''
  const search = query.toLowerCase()
  for (const target of referenceCandidates(doc, cell)) {
    const result = outputs[target.id]
    if (target.type !== 'python' || !result?.functions || result.error || result.stale) continue
    for (const fn of result.functions) {
      const alias = resolveName(target, fn.name)
      const match = [fn.name, alias].find((name) => name.toLowerCase().startsWith(search))
      if (!match) continue
      options.push({
        label: prefix + match,
        displayLabel: prefix + alias + '()',
        type: 'function',
        detail: 'Python · ' + target.name + revision(result),
        info: [fn.signature, fn.documentation].filter(Boolean).join('\n\n'),
        boost: 25,
        apply(view, completion, from, to) {
          const opening = view.state.sliceDoc(to, to + 1) === '('
          view.dispatch({
            changes: { from, to, insert: alias + (opening ? '' : '()') },
            selection: { anchor: from + alias.length + 1 },
            annotations: pickedCompletion.of(completion),
            userEvent: 'input.complete',
          })
          current().onReference(target.id, fn.name, alias)
        },
      })
    }
  }
  return options
}

// Repérer les alias de FROM et JOIN dans la requête en cours, sans utiliser
// les chaînes de caractères ou commentaires comme des noms de tables.
function sqlAliases(ctx: CompletionContext) {
  const aliases = new Map<string, string>()
  let node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
  while (node.parent && node.name !== 'Statement') node = node.parent
  for (let item = node.firstChild; item; item = item.nextSibling) {
    if (item.name !== 'Keyword' || !/^(from|join)$/i.test(ctx.state.sliceDoc(item.from, item.to)))
      continue
    const table = item.nextSibling
    if (!table || !['Identifier', 'QuotedIdentifier'].includes(table.name)) continue
    let alias = table.nextSibling
    if (alias && /^as$/i.test(ctx.state.sliceDoc(alias.from, alias.to))) alias = alias.nextSibling
    if (!alias || alias.name !== 'Identifier') continue
    const name = ctx.state.sliceDoc(table.from, table.to).replace(/^"|"$/g, '').toLowerCase()
    aliases.set(name, ctx.state.sliceDoc(alias.from, alias.to))
  }
  return aliases
}

function sqlCompletions(
  ctx: CompletionContext,
  current: Current,
  ref: ReturnType<typeof referencePrefix>,
) {
  const { cell, doc, outputs } = current()
  const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
  if (['String', 'LineComment', 'BlockComment'].includes(node.name)) return null
  const quoted = node.name === 'QuotedIdentifier' && ctx.state.sliceDoc(node.from, node.from + 1) === '"'
  const word = ctx.matchBefore(/[\p{L}\d_]+$/u)
  const from = ref?.from ?? (quoted ? node.from : (word?.from ?? ctx.pos))
  const to = quoted ? node.to : ctx.pos
  const query = ref?.query ?? ctx.state.sliceDoc(from + Number(quoted), ctx.pos).toLowerCase()
  const left = ctx.state.sliceDoc(Math.max(0, from - 150), from)
  if (/\b(?:FROM|JOIN)\s+$/i.test(left)) {
    const options = referenceCandidates(doc, cell)
      .filter(
        (target) =>
          target.name.startsWith(query) &&
          (['data', 'sql', 'chart'].includes(target.type) ||
            tableColumns(outputs?.[target.id]) !== null),
      )
      .map((target) => referenceOption(current, target, Boolean(ref)))
    return options.length ? { from, to, options, filter: false } : null
  }
  if (ref) return null
  const qualifier = /"?([a-z]\w*)"?\.$/i.exec(left)?.[1].toLowerCase()
  if (!query && !ctx.explicit && !qualifier && !quoted && !/\b(?:select|where|by|on)\s+$/i.test(left))
    return null
  const aliases = sqlAliases(ctx)
  const tables = doc.cells.filter((target) => cell.dependsOn.includes(target.id))
  const fields: { name: string; table: Cell; alias: string }[] = []
  const counts = new Map<string, number>()
  for (const table of tables) {
    const alias = aliases.get(table.name) ?? table.name
    if (qualifier && alias.toLowerCase() !== qualifier) continue
    for (const name of tableColumns(outputs?.[table.id]) ?? []) {
      const key = name.toLowerCase()
      if (!key.startsWith(query)) continue
      fields.push({ name, table, alias })
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const options: Completion[] = fields.map(({ name, table, alias }) => {
    const ambiguous = (counts.get(name.toLowerCase()) ?? 0) > 1
    const prefix = ambiguous && !qualifier ? sqlIdentifier(alias) + '.' : ''
    return {
      label: name,
      detail: 'Colonne · ' + table.name + revision(outputs?.[table.id]),
      type: 'property',
      apply: prefix + sqlIdentifier(name),
    }
  })
  if (!qualifier && !quoted) {
    for (const target of tables) {
      if (target.name.startsWith(query)) options.push(referenceOption(current, target, false))
    }
  }
  return options.length ? { from, to, options, filter: false } : null
}

// On ne lit ni objets ni résultats à l'exécution pour suggérer une méthode.
const memberNames = {
  console: ['log', 'warn', 'error'],
  python: ['append', 'extend', 'items', 'keys', 'values', 'get', 'sort', 'count', 'index'],
  javascript: [
    'map',
    'filter',
    'reduce',
    'find',
    'length',
    'slice',
    'sort',
    'flatMap',
    'forEach',
    'join',
  ],
}

function members(type: CellType): CompletionSource {
  return ifNotIn(['String', 'LineComment', 'BlockComment', 'Comment'], (ctx) => {
    const member = ctx.matchBefore(/(?:[\w$]+|[)\]])\.[a-z_\d]*$/i)
    if (!member) return null
    const receiver = member.text.split('.')[0]
    const group = type === 'python' ? 'python' : receiver === 'console' ? 'console' : 'javascript'
    return {
      from: member.from + receiver.length + 1,
      options: memberNames[group].map((label) => ({
        label,
        type: label === 'length' ? 'property' : 'method',
      })),
      validFor: /^\w*$/,
    }
  })
}

// Les suggestions intégrées fournissent les mots-clés et les noms locaux.
// On les masque pendant une commande ou une référence explicite.
export function editorCompletions(current: () => Props): CompletionSource[] {
  const type = current().cell.type
  const notebook = notebookCompletions(current)
  if (['markdown', 'data', 'parameter', 'chart'].includes(type)) return [notebook]
  const state = EditorState.create({ extensions: [langs[type]] })
  const native = [...state.languageDataAt<CompletionSource>('autocomplete', 0)]
  if (type !== 'sql') native.push(members(type))
  return [
    notebook,
    ...native.map(
      (source): CompletionSource =>
        (ctx) =>
          commandPrefix(ctx) || referencePrefix(ctx) ? null : source(ctx),
    ),
  ]
}

function notebookCompletions(current: () => Props): CompletionSource {
  return (ctx) => {
    const { cell, doc } = current()
    if (commandPrefix(ctx)) {
      const prefix = ctx.state.sliceDoc(0, ctx.pos)
      const commands = matchingCommands(prefix, cell.type, ctx.pos < ctx.state.doc.length)
      if (!commands.length) return null
      const options: Completion[] = commands.map(({ label, detail, action }) => ({
        label,
        detail,
        type: 'keyword',
        apply(view, completion, from, to) {
          const rest = view.state.sliceDoc(to)
          closeCompletion(view)
          if (action === 'ai' || action === 'upload' || action === cell.type) {
            view.dispatch({
              ...insertCompletionText(view.state, '', from, to),
              annotations: pickedCompletion.of(completion),
            })
            if (action === 'ai' || action === 'upload') current().onCommand(action)
          } else {
            current().onConvert(action, rest)
          }
        },
      }))
      return { from: 0, options, filter: false }
    }

    const ref = referencePrefix(ctx)
    if (cell.type === 'sql') {
      const suggestions = sqlCompletions(ctx, current, ref)
      if (suggestions || !ref) return suggestions
    }
    const functionInputs = new Set(cell.bindings?.map((item) => item.cellId))
    if (ref) {
      const options = referenceCandidates(doc, cell)
        .filter((target) => !functionInputs.has(target.id) && target.name.startsWith(ref.query))
        .map((target) => referenceOption(current, target, true))
      options.push(...pythonFunctions(current, ref.query, true))
      return options.length ? { from: ref.from, options, filter: false } : null
    }

    if (!['javascript', 'typescript', 'python'].includes(cell.type)) return null
    const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
    if (['String', 'LineComment', 'BlockComment', 'Comment'].includes(node.name)) return null
    const word = ctx.matchBefore(/[a-z_][a-z_\d]*$/i)
    const offset = word?.from ?? ctx.pos
    if (offset > 0 && ctx.state.sliceDoc(offset - 1, offset) === '.') return null
    if (!word && !ctx.explicit) return null
    const options = doc.cells
      .filter((target) => !functionInputs.has(target.id) && cell.dependsOn.includes(target.id))
      .map((target) => referenceOption(current, target, false))
    options.push(...pythonFunctions(current, word?.text ?? '', false))
    return options.length ? { from: offset, options } : null
  }
}

function shortcuts(current: () => Props) {
  return Prec.highest(
    keymap.of([
      { key: 'Tab', run: acceptCompletion },
      {
        key: 'Shift-Enter',
        run(view) {
          closeCompletion(view)
          current().onRun()
          return true
        },
      },
      {
        key: 'Alt-Enter',
        run(view) {
          closeCompletion(view)
          current().onNext()
          return true
        },
      },
    ]),
  )
}

export default function Editor(props: Props) {
  const { cell, autoFocus, autoDetect, onCommand, onConvert } = props
  const latest = useRef(props)
  latest.current = props
  const markdown = cell.type === 'markdown'
  const [dismissed, dismiss] = useState('')
  const suggestion = useMemo(
    () => (autoDetect && markdown ? detectContent(cell.source) : null),
    [autoDetect, markdown, cell.source],
  )
  const kind = suggestion?.kind === 'code' ? suggestion.languages.join('-') : suggestion?.kind
  const changed = useCallback((source: string) => {
    if (!source) dismiss('')
    latest.current.onChange(source)
  }, [])
  const setup = useMemo(
    () => ({
      lineNumbers: !markdown,
      highlightActiveLine: false,
      highlightActiveLineGutter: false,
      foldGutter: false,
      autocompletion: false,
      highlightSelectionMatches: false,
    }),
    [markdown],
  )
  const ext = useMemo(() => {
    const current = () => latest.current
    return [
      langs[cell.type],
      syntax,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': 'Contenu de ' + cell.name,
        'aria-keyshortcuts': 'Shift+Enter Alt+Enter Control+Space',
        spellcheck: 'false',
      }),
      shortcuts(current),
      tooltips({ parent: document.body }),
      autocompletion({
        override: editorCompletions(current),
        tooltipClass: () => 'trame-completions',
        activateOnTypingDelay: 30,
        interactionDelay: 0,
        icons: false,
      }),
    ]
  }, [cell.type, cell.name])
  return (
    <>
      <CodeMirror
        key={cell.id + cell.type}
        value={cell.source}
        onChange={changed}
        onCreateEditor={(view) => {
          if (autoFocus && cell.bindings?.some((fn) => cell.source === fn.alias + '()'))
            view.dispatch({ selection: { anchor: cell.source.length - 1 } })
        }}
        autoFocus={autoFocus}
        theme={theme}
        extensions={ext}
        maxHeight="420px"
        indentWithTab={false}
        basicSetup={setup}
        placeholder={
          markdown
            ? 'Écrivez une note, / pour les commandes, @ pour citer un résultat…'
            : cell.type === 'data'
              ? 'Collez les lignes au format JSON…'
              : '/ pour les commandes, @ pour lier une cellule…'
        }
      />
      {suggestion && kind && kind !== dismissed && (
        <div className="editor-suggestion" role="group" aria-label="Suggestion de conversion">
          {suggestion.kind === 'table' ? (
            <>
              <Table2 aria-hidden="true" />
              <span role="status">Tableau détecté</span>
              <button type="button" onClick={() => onCommand('paste', suggestion.source)}>
                Importer le tableau
              </button>
            </>
          ) : (
            <>
              <ArrowRightLeft aria-hidden="true" />
              <span role="status">Convertir en</span>
              {suggestion.languages.map((lang) => (
                <button type="button" key={lang} onClick={() => onConvert(lang, suggestion.source)}>
                  {types[lang]}
                </button>
              ))}
            </>
          )}
          <button
            type="button"
            className="dismiss-suggestion"
            aria-label="Masquer la suggestion"
            title="Garder la note"
            onClick={() => dismiss(kind)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  )
}
