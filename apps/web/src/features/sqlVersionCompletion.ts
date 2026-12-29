import {
  insertCompletionText,
  pickedCompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete'
import { sqlMutationTarget, sqlTables, type Cell, type Notebook } from '@trame/domain'
import { referenceCandidates } from '@/lib/detection'
import type { Session } from '@/lib/session'
import { isQueryVersion, isSqlPreview, sqlVersionDate } from '@/lib/sql-query'

type Current = () => {
  cell: Cell
  doc: Notebook
  sqlVersions?: Pick<Session, 'registry' | 'sqlHistory'>
  onReference: (id: string) => void
}

// Réserver l'analyse SQL au suffixe collé à un identifiant. « FROM @ »
// reste le sélecteur de tables, y compris si une version existe déjà.
export function sqlVersionPrefix(ctx: CompletionContext) {
  return ctx
    .matchBefore(/[\w"`\]]@(?:v\d{0,16})?$/i)
    ?.text.slice(1)
    .toLowerCase()
}

export function sqlVersionCompletions(ctx: CompletionContext, prefix: string, current: Current) {
  const { cell, doc, sqlVersions } = current()
  if (!sqlVersions) return null
  const source = ctx.state.sliceDoc(0, ctx.pos)
  const table = sqlTables(source).at(-1)
  if (!table || table.to !== ctx.pos || table.revision === undefined) return null
  if (sqlMutationTarget(source)?.from === table.from) return null
  const target = referenceCandidates(doc, cell).find((c) => c.name === table.name)
  if (!target || target.type === 'parameter' || isSqlPreview(target)) return null

  // Remplacer aussi la fin de la version si le curseur est dans « @v12 ».
  const right = ctx.state.sliceDoc(ctx.pos, ctx.pos + 18)
  const suffix = (prefix === '@' ? /^(?:v\d*)?/i : /^\d*/).exec(right)![0]
  if (/^[\w$]/.test(right.slice(suffix.length))) return null
  const { registry, sqlHistory } = sqlVersions
  const options: Completion[] = []
  for (const entry of registry.history(target.id)) {
    const label = '@v' + entry.revision
    if (!label.startsWith(prefix) || !isQueryVersion(entry)) continue
    const detached = sqlHistory.detachedVersion(cell.id, target.name, entry.revision)
    const operation = entry.mutation ? entry.mutation.operation + ', ' : ''
    const detail = operation + entry.summary + ', ' + sqlVersionDate.format(new Date(entry.at))
    const option: Completion = {
      label,
      type: 'constant',
      detail: detached ? 'Relier à cette session' : detail,
      ...(detached && { info: target.name + label + ', ' + detail }),
      apply(view, completion, from, to) {
        if (!entry.available || current().sqlVersions?.sqlHistory !== sqlHistory) return
        view.dispatch({
          ...insertCompletionText(view.state, label, from, to),
          annotations: pickedCompletion.of(completion),
        })
        if (detached) sqlHistory.reconnectVersion(cell.id, target.name, entry.revision)
        current().onReference(target.id)
      },
    }
    if (label === prefix) options.unshift(option)
    else options.push(option)
  }
  if (!options.length) return null
  return { from: ctx.pos - prefix.length, to: ctx.pos + suffix.length, options, filter: false }
}
