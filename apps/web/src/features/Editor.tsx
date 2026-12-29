import { ariaShortcut, bindings, isFormatShortcut } from '@/lib/shortcuts'
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror'
import { isolateHistory } from '@codemirror/commands'
import { python } from '@codemirror/lang-python'
import { sql, SQLite } from '@codemirror/lang-sql'
import { javascript } from '@codemirror/lang-javascript'
import { rust } from '@codemirror/lang-rust'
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
import { EditorView, keymap, tooltips, type ViewUpdate } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { useCallback, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { ArrowRightLeft, Table2, X } from 'lucide-react'
import {
  linkedLabel,
  sqlMutationTarget,
  sqlTables,
  writableTable,
  type Cell,
  type CellType,
  type Notebook,
} from '@trame/domain'
import { isKernelLanguage } from '@trame/execution-contract'
import {
  detectContent,
  matchingCommands,
  referenceCandidates,
  referenceText,
  sqlColumns,
  sqlIdentifier,
  tableColumns,
} from '../lib/detection'
import type { Output, Session } from '../lib/session'
import { functionCompletions, revision } from './functionCompletion'
import { kernelCompletion } from './kernelCompletion'
import { sqlVersionCompletions, sqlVersionPrefix } from './sqlVersionCompletion'
import { types } from '../lib/templates'
import { useNoteTools } from './NoteToolbar'
import type { AttachImage } from './useNoteImages'
import { rLanguage } from './rLanguage'
import { linkedSymbols } from './referenceInfo'
import { referenceMarks } from './referenceMarks'

const theme = EditorView.theme({
  '&': { background: 'transparent', color: 'var(--color-heading)', fontSize: 'var(--text-cell)' },
  '.cm-content': { padding: '12px 10px', caretColor: 'var(--color-primary)' },
  '.cm-gutters': {
    background: 'transparent',
    borderRight: '1px solid var(--color-border)',
    color: 'var(--color-muted-foreground)',
    padding: '0 9px',
  },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '18px' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.7' },
  '&.cm-focused': { outline: 'none' },
  '.cm-selectionBackground': { background: 'var(--color-active)' },
})
const syntax = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [t.link, t.url], color: 'var(--color-primary)', textDecoration: 'none' },
    {
      tag: [t.keyword, t.controlKeyword, t.operatorKeyword],
      color: 'var(--color-keyword)',
      fontWeight: '550',
    },
    { tag: [t.string, t.special(t.string)], color: 'var(--color-primary)' },
    { tag: [t.number, t.bool, t.null], color: 'var(--color-literal)' },
    { tag: [t.comment], color: 'var(--color-muted-foreground)', fontStyle: 'italic' },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.standard(t.name), t.typeName],
      color: 'var(--color-identifier)',
    },
    { tag: [t.heading, t.strong], fontWeight: 'bold', color: 'var(--color-primary)' },
  ]),
)
const langs = {
  sql: sql({ dialect: SQLite, upperCaseKeywords: true }),
  javascript: javascript(),
  typescript: javascript({ typescript: true }),
  rust: rust(),
  r: rLanguage,
  python: python(),
  markdown: markdown(),
  data: javascript(),
  chart: javascript(),
  parameter: javascript(),
  quality: javascript(),
}

type Props = {
  cell: Cell
  doc: Notebook
  outputs?: Record<string, Output>
  sqlVersions?: Pick<Session, 'registry' | 'sqlHistory'>
  queryKernel?: Session['queryKernel']
  onChange: (source: string, separateUndo?: boolean) => void
  onFormat?: () => void
  applyFormat?: Ref<(text: string) => void>
  onImage?: AttachImage
  onRun: () => void
  onNext: () => void
  onConvert: (type: CellType, source: string) => void
  onCommand: (command: 'ai' | 'upload' | 'paste', text?: string) => void
  onJump?: (id: string) => void
  onReference: (id: string, functionName?: string, alias?: string) => void
  autoDetect: boolean
  autoFocus?: boolean
}

function commandPrefix(ctx: CompletionContext) {
  return ctx.pos <= 12 && /^\/[a-z]*$/i.test(ctx.state.sliceDoc(0, ctx.pos))
}

function referencePrefix(ctx: CompletionContext, type: CellType) {
  const match = ctx.matchBefore(
    type === 'javascript' || type === 'typescript'
      ? /(?:^|[^\p{L}\p{N}_@])@[a-z\d_]*(?:\.[a-z\d_]*)?$/iu
      : /(?:^|[^\p{L}\p{N}_@])@[a-z\d_]*$/iu,
  )
  if (!match) return null
  const offset = match.text.indexOf('@')
  return { from: match.from + offset, query: match.text.slice(offset + 1).toLowerCase() }
}

type Current = () => Props

function referenceOption(current: Current, target: Cell, explicit: boolean): Completion {
  const { cell, outputs } = current()
  const output = outputs?.[target.id]
  const view = target.view || output?.view
  const format = view ? 'Vue DuckDB' : target.lakeId ? 'Table versionnée' : linkedLabel(target)
  return {
    label: (explicit ? '@' : '') + target.name,
    detail:
      format && cell.type === 'python'
        ? view
          ? 'Vue DuckDB complète avec Podman'
          : format + ' avec Python sur Podman'
        : (format ?? types[target.type]) +
          (target.disabled
            ? ' (désactivée)'
            : target.lakeId
              ? output?.lake
                ? ' v' + output.lake.version
                : ''
              : view
                ? ''
                : revision(output)),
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

// Les positions du lexer incluent @vN et VERSION AS OF. CodeMirror repère
// l'alias suivant, y compris si une même table apparaît sous deux versions.
function sqlAliases(ctx: CompletionContext) {
  const aliases = new Map<string, Map<string, number | undefined>>()
  let node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
  while (node.parent && node.name !== 'Statement') node = node.parent
  if (node.name !== 'Statement') {
    // L'espace après WHERE peut être en dehors du dernier nœud Statement.
    const previous = node.childBefore(ctx.pos)
    if (previous?.name !== 'Statement' || previous.lastChild?.name === ';') return aliases
    node = previous
  }
  for (const { name, revision, to } of sqlTables(ctx.state.sliceDoc(node.from, node.to))) {
    let token = node.resolveInner(node.from + to, -1).nextSibling
    while (
      token &&
      (token.name.endsWith('Comment') || /^as$/i.test(ctx.state.sliceDoc(token.from, token.to)))
    )
      token = token.nextSibling
    const alias =
      token && ['Identifier', 'QuotedIdentifier'].includes(token.name)
        ? ctx.state.sliceDoc(token.from, token.to).replace(/^"|"$/g, '').replaceAll('""', '"')
        : name
    const uses = aliases.get(name) ?? new Map<string, number | undefined>()
    // Une collision de noms ne permet pas de choisir arbitrairement une révision.
    uses.set(alias, uses.has(alias) && uses.get(alias) !== revision ? 0 : revision)
    aliases.set(name, uses)
  }
  return aliases
}

function sqlCompletions(
  ctx: CompletionContext,
  current: Current,
  ref: ReturnType<typeof referencePrefix>,
) {
  const props = current()
  const { cell, doc, outputs } = props
  const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
  if (['String', 'LineComment', 'BlockComment'].includes(node.name)) return null
  const quoted = node.name === 'QuotedIdentifier' && ctx.state.sliceDoc(node.from, node.from + 1) === '"'
  const word = ctx.matchBefore(/[\p{L}\d_]+$/u)
  const from = ref?.from ?? (quoted ? node.from : (word?.from ?? ctx.pos))
  const to = quoted ? node.to : ctx.pos
  const query = ref?.query ?? ctx.state.sliceDoc(from + Number(quoted), ctx.pos).toLowerCase()
  const left = ctx.state.sliceDoc(Math.max(0, from - 150), from)
  const writing = /\b(?:UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+$/i.test(left)
  if (writing || /\b(?:FROM|JOIN)\s+$/i.test(left)) {
    const options = referenceCandidates(doc, cell)
      .filter((target) => {
        if (!target.name.startsWith(query)) return false
        const receipt = outputs?.[target.id]?.mutation?.writerId === target.id
        if (writing)
          return writableTable(target) && !outputs?.[target.id]?.view && !target.disabled && !receipt
        return (
          !receipt &&
          (['data', 'sql', 'chart'].includes(target.type) || tableColumns(outputs?.[target.id]) !== null)
        )
      })
      .map((target) => referenceOption(current, target, Boolean(ref)))
    return writing || options.length ? { from, to, options, filter: false } : null
  }
  if (ref) return null
  const qualifier = /"?([a-z]\w*)"?\.$/i.exec(left)?.[1].toLowerCase()
  const assignment = /\bSET\s+$/i.test(left) && sqlMutationTarget(ctx.state.sliceDoc(0, from))
  if (
    !assignment &&
    !query &&
    !ctx.explicit &&
    !qualifier &&
    !quoted &&
    !/\b(?:select|where|by|on)\s+$/i.test(left)
  )
    return null
  // SET porte toujours sur la table courante, même si FROM lit une révision.
  const aliases = assignment ? undefined : sqlAliases(ctx)
  const tables = doc.cells.filter(
    (target) => cell.dependsOn.includes(target.id) && (!assignment || target.name === assignment.name),
  )
  const fields: { name: string; detail: string; alias: string }[] = []
  const counts = new Map<string, number>()
  for (const table of tables) {
    const output = outputs?.[table.id]
    const uses = aliases?.get(table.name) ?? [[table.name, undefined] as const]
    for (const [alias, version] of uses) {
      if (qualifier && alias.toLowerCase() !== qualifier) continue
      const source =
        version !== undefined
          ? 'Colonne de ' + table.name + '@v' + version
          : table.view || output?.view
            ? 'Colonne de la vue ' + table.name
            : 'Colonne de ' + table.name + (table.lakeId ? '' : revision(output))
      for (const { name, type } of sqlColumns(table, version, props) ?? []) {
        const key = name.toLowerCase()
        if (!key.startsWith(query)) continue
        fields.push({ name, detail: type ? source + ', ' + type : source, alias })
        counts.set(key, (counts.get(key) ?? 0) + 1)
      }
    }
  }
  const options: Completion[] = fields.map(({ name, detail, alias }) => {
    const ambiguous = (counts.get(name.toLowerCase()) ?? 0) > 1
    const prefix = ambiguous && !qualifier ? sqlIdentifier(alias) + '.' : ''
    return {
      label: name,
      detail,
      type: 'property',
      apply: prefix + sqlIdentifier(name),
    }
  })
  if (!assignment && !qualifier && !quoted) {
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
  rust: ['as_f64', 'as_i64', 'as_u64', 'as_str', 'as_bool', 'as_array', 'as_object', 'is_null'],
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

function members(type: CellType, current: Current): CompletionSource {
  return ifNotIn(['String', 'LineComment', 'BlockComment', 'Comment'], (ctx) => {
    const member = ctx.matchBefore(/(?:[\w$]+|[)\]])\.[a-z_\d]*$/i)
    if (!member) return null
    const receiver = member.text.split('.')[0]
    const from = member.from + receiver.length + 1
    if (
      (type === 'javascript' || type === 'typescript') &&
      /^[a-z][a-z0-9_]*$/.test(receiver) &&
      (!member.from || ctx.state.sliceDoc(member.from - 1, member.from) !== '.')
    ) {
      const options = functionCompletions(current, { kind: 'member', receiver })
      if (options.length) return { from, options, validFor: /^\w*$/ }
    }
    if (type === 'rust' && !ctx.matchBefore(/\binputs(?:\[[^\]\n]+\])+\.[a-z_\d]*$/)) return null
    const group =
      type === 'python' || type === 'rust' ? type : receiver === 'console' ? 'console' : 'javascript'
    return {
      from,
      options: memberNames[group].map((label) => ({
        label,
        ...(type === 'rust' && { apply: label + '()', detail: 'Valeur JSON' }),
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
  if (['markdown', 'data', 'parameter', 'chart', 'quality'].includes(type)) return [notebook]
  const state = EditorState.create({ extensions: [langs[type]] })
  const native = [...state.languageDataAt<CompletionSource>('autocomplete', 0)]
  if (type !== 'sql' && type !== 'r') native.push(members(type, current))
  if (type === 'python' || type === 'r')
    native.push(
      ifNotIn(
        ['String', 'Comment', 'LineComment', 'BlockComment'],
        kernelCompletion(type, () => current().queryKernel),
      ),
    )
  return [
    notebook,
    ...native.map(
      (source): CompletionSource =>
        (ctx) =>
          commandPrefix(ctx) || referencePrefix(ctx, type) || (type === 'sql' && sqlVersionPrefix(ctx))
            ? null
            : source(ctx),
    ),
  ]
}

function notebookCompletions(current: () => Props): CompletionSource {
  return (ctx) => {
    const { cell, doc, outputs } = current()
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

    const ref = referencePrefix(ctx, cell.type)
    if (cell.type === 'sql') {
      const version = sqlVersionPrefix(ctx)
      if (version) return sqlVersionCompletions(ctx, version, current)
      const suggestions = sqlCompletions(ctx, current, ref)
      if (suggestions || !ref) return suggestions
    }
    if (!ref && !isKernelLanguage(cell.type)) return null
    if (!ref || cell.type === 'javascript' || cell.type === 'typescript') {
      const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1)
      if (['String', 'LineComment', 'BlockComment', 'Comment'].includes(node.name)) return null
    }
    const functionInputs = new Set(cell.bindings?.map((item) => item.cellId))
    if (ref) {
      const namespaces = new Set(cell.bindings?.map(({ alias }) => alias.split('.')[0]))
      const candidates = referenceCandidates(doc, cell)
      const options = candidates
        .filter(
          (target) =>
            !functionInputs.has(target.id) &&
            (cell.type === 'sql' ||
              !outputs?.[target.id]?.view ||
              (cell.type === 'python' && target.view)) &&
            !namespaces.has(target.name) &&
            target.name.startsWith(ref.query),
        )
        .map((target) => referenceOption(current, target, true))
      options.push(...functionCompletions(current, { kind: 'reference', query: ref.query, candidates }))
      return options.length ? { from: ref.from, options, filter: false } : null
    }

    const word = ctx.matchBefore(/[a-z_][a-z_\d]*$/i)
    const offset = word?.from ?? ctx.pos
    if (offset > 0 && ctx.state.sliceDoc(offset - 1, offset) === '.') return null
    if (!word && !ctx.explicit) return null
    const options = doc.cells
      .filter(
        (target) =>
          ((!target.view && !outputs?.[target.id]?.view) || (cell.type === 'python' && target.view)) &&
          !functionInputs.has(target.id) &&
          cell.dependsOn.includes(target.id),
      )
      .map((target) => referenceOption(current, target, false))
    options.push(...functionCompletions(current, { kind: 'word', query: word?.text ?? '' }))
    return options.length ? { from: offset, options } : null
  }
}

function shortcuts(current: () => Props) {
  return Prec.highest(
    keymap.of([
      { key: 'Tab', run: acceptCompletion },
      {
        key: bindings.cell,
        run(view) {
          closeCompletion(view)
          current().onRun()
          return true
        },
      },
      {
        key: bindings.insert,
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
  const editor = useRef<ReactCodeMirrorRef>(null)
  useImperativeHandle(
    props.applyFormat,
    () => (text) => {
      const view = editor.current?.view
      if (!view || view.composing || view.state.doc.toString() !== latest.current.cell.source) return
      closeCompletion(view)
      const { doc, selection } = view.state
      const head = selection.main.head
      view.dispatch({
        changes: { from: 0, to: doc.length, insert: text },
        selection: { anchor: head === doc.length ? text.length : Math.min(head, text.length) },
        annotations: isolateHistory.of('full'),
        userEvent: 'input.format',
      })
    },
    [],
  )
  const markdown = cell.type === 'markdown'
  const tools = useNoteTools(cell, props.doc, props.outputs, props.onImage)
  const noteExtension = tools.extension
  const [dismissed, dismiss] = useState('')
  const suggestion = useMemo(
    () => (autoDetect && markdown ? detectContent(cell.source) : null),
    [autoDetect, markdown, cell.source],
  )
  const kind = suggestion?.kind === 'code' ? suggestion.languages.join('-') : suggestion?.kind
  const changed = useCallback(
    (source: string, update: ViewUpdate) => {
      if (!source) dismiss('')
      const restored = tools.history.restore(source, latest.current.cell.images)
      if (restored && latest.current.onImage) return latest.current.onImage(source, restored)
      latest.current.onChange(
        source,
        update.transactions.some((t) => t.isUserEvent('input.format')),
      )
    },
    [tools.history],
  )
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
  const aliases = cell.bindings?.map((b) => b.cellId + '=' + b.alias).join(',')
  // biome-ignore lint/correctness/useExhaustiveDependencies: le graphe projeté et les alias suffisent, la cellule change à chaque frappe.
  const symbols = useMemo(
    () => linkedSymbols(cell, props.doc.cells),
    [cell.type, props.doc.cells, aliases],
  )
  const ext = useMemo(() => {
    const current = () => latest.current
    return [
      langs[cell.type],
      syntax,
      referenceMarks(cell.type, symbols, current),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        'aria-label': 'Contenu de ' + cell.name,
        'aria-keyshortcuts': [
          ariaShortcut('cell'),
          ariaShortcut('insert'),
          ariaShortcut('completion'),
          ...(current().onFormat ? [ariaShortcut('format')] : []),
          ...(symbols.length ? [ariaShortcut('source')] : []),
        ].join(' '),
        spellcheck: 'false',
      }),
      shortcuts(current),
      EditorView.domEventHandlers({
        keydown(event) {
          const format = current().onFormat
          if (!format || !isFormatShortcut(event)) return false
          format()
          return true
        },
      }),
      noteExtension,
      tooltips({ parent: document.body }),
      autocompletion({
        override: editorCompletions(current),
        tooltipClass: () =>
          'z-45! motion-safe:animate-in motion-safe:fade-in motion-safe:animation-duration-100 rounded-lg! border! border-border! bg-background! text-foreground! shadow-flyout! [&>ul]:min-w-[min(15rem,85vw)]! [&>ul]:max-w-[min(23rem,85vw)]! [&>ul]:max-h-[min(19rem,45vh)]! [&>ul]:overscroll-contain [&>ul]:p-1! [&>ul]:font-mono! [&>ul]:text-xs! [&_li]:flex! [&_li]:min-h-8 [&_li]:items-center [&_li]:gap-3 [&_li]:rounded-md [&_li]:px-2! [&_li:hover]:bg-paper! [&_li[aria-selected]]:bg-active! [&_li[aria-selected]]:text-accent-foreground! [&_.cm-completionLabel]:truncate [&_.cm-completionMatchedText]:font-semibold [&_.cm-completionMatchedText]:text-primary [&_.cm-completionMatchedText]:no-underline! [&_.cm-completionDetail]:ml-auto! [&_.cm-completionDetail]:truncate [&_.cm-completionDetail]:font-sans [&_.cm-completionDetail]:text-subtle [&_.cm-completionInfo]:max-w-[min(21rem,85vw)] [&_.cm-completionInfo]:max-h-[min(15rem,32vh)] [&_.cm-completionInfo]:overflow-auto [&_.cm-completionInfo]:rounded-lg [&_.cm-completionInfo]:border-border! [&_.cm-completionInfo]:bg-background! [&_.cm-completionInfo]:p-3! [&_.cm-completionInfo]:font-sans [&_.cm-completionInfo]:text-xs [&_.cm-completionInfo]:wrap-anywhere [&_.cm-completionInfo]:whitespace-pre-wrap [&_.cm-completionInfo]:shadow-flyout',
        activateOnTypingDelay: 30,
        interactionDelay: 0,
        icons: false,
      }),
    ]
  }, [cell.type, cell.name, noteExtension, symbols])
  return (
    <>
      {tools.toolbar}
      <CodeMirror
        ref={editor}
        key={cell.id + cell.type}
        value={cell.source}
        onChange={changed}
        onCreateEditor={(view) => {
          tools.attach(view)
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
              : cell.type === 'rust'
                ? 'Terminez par une expression sans point-virgule ou publiez une fonction avec pub fn.'
                : '/ pour les commandes, @ pour lier une cellule…'
        }
      />
      {tools.preview}
      {suggestion && kind && kind !== dismissed && (
        <div
          className="flex flex-wrap items-center gap-1.5 border-t bg-background px-3 py-2 text-xs text-subtle animate-in fade-in duration-150 [&_svg]:size-4 [&_svg]:text-primary [&_button]:inline-flex [&_button]:min-h-7 [&_button]:items-center [&_button]:rounded-md [&_button]:bg-paper [&_button]:px-2.5 [&_button]:font-medium [&_button]:text-primary [&_button:hover]:bg-active"
          role="group"
          aria-label="Suggestion de conversion"
        >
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
            className="ml-auto bg-transparent!"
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
