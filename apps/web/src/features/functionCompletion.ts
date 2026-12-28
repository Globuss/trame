import { pickedCompletion, type Completion } from '@codemirror/autocomplete'
import type { Cell, Notebook } from '@trame/domain'
import { referenceCandidates } from '@/lib/detection'
import { functionAliases } from '@/lib/functionAliases'
import type { Output } from '@/lib/session'
import { types } from '@/lib/templates'

type EditorContext = {
  cell: Cell
  doc: Notebook
  outputs?: Record<string, Output>
  onReference: (id: string, functionName?: string, alias?: string) => void
}

type Request =
  | { kind: 'reference'; query: string; candidates: Cell[] }
  | { kind: 'member'; receiver: string }
  | { kind: 'word'; query: string }

export function revision(output?: Output) {
  return output?.revision === undefined ? '' : ' (v' + output.revision + ')'
}

// Seule la validation d'une suggestion crée la liaison, même après « finance. ».
export function functionCompletions(current: () => EditorContext, request: Request): Completion[] {
  const { cell, doc, outputs } = current()
  if (!outputs || (cell.type !== 'javascript' && cell.type !== 'typescript')) return []
  const options: Completion[] = []
  const resolveName = functionAliases(doc, cell)
  const explicit = request.kind === 'reference'
  const targets = explicit ? request.candidates : referenceCandidates(doc, cell)
  const prefix = explicit ? '@' : ''
  const search = request.kind === 'member' ? '' : request.query.toLowerCase()
  for (const target of targets) {
    if (target.type !== 'rust' && (request.kind === 'member' || target.type !== 'python')) continue
    const result = outputs[target.id]
    if (!result?.functions?.length || result.error || result.stale) continue
    for (const fn of result.functions) {
      const alias = resolveName(target, fn.name)
      if (request.kind === 'member' && alias !== request.receiver + '.' + fn.name) break
      const insert = request.kind === 'member' ? fn.name : alias
      const match = [fn.name, insert].find((name) => name.toLowerCase().startsWith(search))
      if (!match) continue
      options.push({
        label: prefix + (explicit && target.type === 'rust' ? alias : match),
        displayLabel: prefix + insert + '()',
        type: 'function',
        detail:
          'Fonction ' +
          types[target.type] +
          ' de ' +
          target.name +
          revision(result) +
          (result.publication ? ', session interactive' : ''),
        info: [fn.signature, fn.documentation].filter(Boolean).join('\n\n'),
        boost: 25,
        apply(view, completion, from, to) {
          const opening = view.state.sliceDoc(to, to + 1) === '('
          view.dispatch({
            changes: { from, to, insert: insert + (opening ? '' : '()') },
            selection: { anchor: from + insert.length + 1 },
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
