import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { sqlMutationTarget, sqlTables, type CellType } from '@trame/domain'
import { noteReference } from '@/lib/noteValue'

export type LinkedSymbol = { token: string; cellId: string; kind: 'function' | 'value' }
export type ReferenceRange = { from: number; to: number; symbol: LinkedSymbol; revision?: number }
type SyntaxNode = ReturnType<typeof syntaxTree>['topNode']

function inCode(node: SyntaxNode | null) {
  while (node) {
    if (/^(InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|Comment|URL|Image)$/.test(node.name))
      return true
    node = node.parent
  }
  return false
}

// Un argument de fonction ou une déclaration locale peut masquer une entrée du carnet.
const scopes = new Set([
  'Block',
  'Body',
  'ArrowFunction',
  'FunctionExpression',
  'FunctionDeclaration',
  'MethodDeclaration',
  'FunctionDefinition',
  'ForStatement',
  'LambdaExpression',
])

function localScope(node: SyntaxNode) {
  let scope = node.parent
  if (scope?.name === 'FunctionDeclaration' || scope?.name === 'FunctionDefinition') scope = scope.parent
  while (scope?.parent && !scopes.has(scope.name)) scope = scope.parent
  return scope?.to ?? node.to
}

// L’éditeur ne conserve que le code inséré par la suggestion. On reconnaît les
// symboles liés dans la zone visible sans modifier ce code ni forcer l’analyse.
export function referenceRanges(
  state: EditorState,
  type: CellType,
  symbols: readonly LinkedSymbol[],
  from: number,
  to: number,
): ReferenceRange[] {
  const ranges: ReferenceRange[] = []
  if (!symbols.length || from >= to) return ranges
  const byName = new Map(symbols.map((s) => [s.token, s]))
  const tree = syntaxTree(state)
  function add(name: string, start: number, end: number, revision?: number) {
    const symbol = byName.get(name)
    if (!symbol || start < from || start >= to) return
    ranges.push({ from: start, to: end, symbol, ...(revision !== undefined && { revision }) })
  }

  if (type === 'markdown') {
    // Attendre l'analyse des blocs de code et des liens avant de les décorer.
    if (tree.length <= from) return ranges
    for (const match of state.sliceDoc(from, Math.min(to, tree.length)).matchAll(noteReference)) {
      const start = from + match.index
      if (!inCode(tree.resolveInner(start, 1))) add(match[2], start, start + match[0].length)
    }
    return ranges
  }

  if (type === 'sql') {
    // Réutiliser la grammaire des versions du registre. Garder FROM ou JOIN
    // juste au-dessus de la zone visible et le numéro de version juste après.
    let start = Math.max(0, from - 256)
    const first = tree.resolveInner(start, 1)
    if (first.from < start && /String|Comment/.test(first.name)) start = first.to
    if (start >= to) return ranges
    const source = state.sliceDoc(start, to + 256)
    const target = start === 0 ? sqlMutationTarget(source) : undefined
    if (target) add(target.name, target.from, target.to, target.revision)
    for (const ref of sqlTables(source))
      if (ref.from !== target?.from) add(ref.name, start + ref.from, start + ref.to, ref.revision)
    return ranges
  }

  const js = type === 'typescript' || type === 'javascript'
  const locals = new Map<string, { from: number; to: number }>()
  function local(token: string, at: number) {
    const binding = locals.get(token)
    return binding && binding.from <= at && at < binding.to
  }
  tree.iterate({
    from: Math.max(0, from - 512),
    to,
    enter(ref) {
      const { name, from: a, to: b } = ref
      if (a >= to || b - a > 160) return
      if (type === 'rust' && name === 'Identifier' && state.sliceDoc(a, b) === 'inputs') {
        if (/\.\s*$/.test(state.sliceDoc(Math.max(0, a - 32), a))) return
        const input = /^inputs\s*\[\s*"([a-z]\w{0,63})"\s*\]/.exec(state.sliceDoc(a, a + 128))
        if (input) add(input[1], a, a + input[0].length)
        return
      }
      if (type === 'r' && name.startsWith('variableName')) {
        if (/(?:[$@]|::)\s*$/.test(state.sliceDoc(Math.max(0, a - 32), a))) return
        if (/^\s*(?:<<?-|=(?!=))/.test(state.sliceDoc(b, b + 32))) return
        add(state.sliceDoc(a, b).replace(/^`|`$/g, ''), a, b)
        return
      }
      if (!js && type !== 'python') return
      if (js && name === 'MemberExpression') {
        const receiver = ref.node.firstChild
        if (receiver?.name !== 'VariableName' || ref.node.lastChild?.name !== 'PropertyName') return
        const alias = state.sliceDoc(a, b).replace(/\s/g, '')
        if (byName.get(alias)?.kind !== 'function') return
        if (!local(state.sliceDoc(a, receiver.to), a)) add(alias, a, b)
        return false
      }
      const shorthand =
        name === 'PropertyDefinition' && ref.matchContext(['Property']) && !ref.node.nextSibling
      if (!shorthand && name !== 'VariableName' && name !== 'VariableDefinition') return
      const token = state.sliceDoc(a, b)
      if (local(token, a)) return
      const node = ref.node
      const parent = node.parent
      // Dans « prix = prix + 1 », seule la partie droite lit encore l'entrée.
      if (
        (parent?.name === 'AssignStatement' && node.nextSibling?.name === 'AssignOp') ||
        (parent?.name === 'AssignmentExpression' && node.nextSibling?.name === 'Equals')
      ) {
        locals.set(token, { from: parent.to, to: localScope(node) })
        return
      }
      if (
        name === 'VariableDefinition' ||
        (type === 'python' &&
          ((parent?.name === 'ParamList' && node.prevSibling?.name !== 'AssignOp') ||
            parent?.name === 'FunctionDefinition'))
      ) {
        locals.set(token, { from: a, to: localScope(node) })
        return
      }
      if (
        node.nextSibling?.name === 'AssignOp' ||
        node.nextSibling?.name === 'Equals' ||
        node.prevSibling?.name === 'for'
      )
        return
      add(token, a, b)
    },
  })
  return ranges
}
