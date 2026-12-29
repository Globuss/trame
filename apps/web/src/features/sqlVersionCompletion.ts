import {
  insertCompletionText,
  pickedCompletion,
  type Completion,
  type CompletionContext,
} from '@codemirror/autocomplete'
import { sqlMutationTarget, sqlTables, type Cell, type Notebook } from '@trame/domain'
import { snapshotLabel } from '@/lake/snapshotLabels'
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
  if (!target || target.type === 'parameter' || (!target.lakeId && isSqlPreview(target))) return null

  // Remplacer aussi la fin de la version si le curseur est dans « @v12 ».
  const right = ctx.state.sliceDoc(ctx.pos, ctx.pos + 18)
  const suffix = (prefix === '@' ? /^(?:v\d*)?/i : /^\d*/).exec(right)![0]
  if (/^[\w$]/.test(right.slice(suffix.length))) return null
  const { registry, sqlHistory } = sqlVersions
  const options: Completion[] = []
  const versions = target.lakeId
    ? sqlHistory.snapshots(target.lakeId)
    : registry.history(target.id).filter(isQueryVersion)
  for (const version of versions) {
    const entry = typeof version === 'number' ? undefined : version
    const revision = typeof version === 'number' ? version : version.revision
    const label = '@v' + revision
    if (!label.startsWith(prefix)) continue
    const detached = entry && sqlHistory.detachedVersion(cell.id, target.name, revision)
    const operation = entry?.mutation ? entry.mutation.operation + ', ' : ''
    const detail = entry
      ? operation + entry.summary + ', ' + sqlVersionDate.format(new Date(entry.at))
      : snapshotLabel(revision, sqlHistory.snapshotInfo(target.lakeId!))
    const option: Completion = {
      label,
      type: 'constant',
      detail: detached ? 'Relier à cette session' : detail,
      ...(detached && { info: target.name + label + ', ' + detail }),
      apply(view, completion, from, to) {
        const state = current()
        if (state.sqlVersions?.sqlHistory !== sqlHistory || (entry && !entry.available)) return
        if (!state.doc.cells.some((c) => c.id === target.id && c.lakeId === target.lakeId)) return
        view.dispatch({
          ...insertCompletionText(view.state, label, from, to),
          annotations: pickedCompletion.of(completion),
        })
        if (detached) sqlHistory.reconnectVersion(cell.id, target.name, revision)
        state.onReference(target.id)
      },
    }
    if (label === prefix) options.unshift(option)
    else options.push(option)
  }
  if (!options.length) return null
  return { from: ctx.pos - prefix.length, to: ctx.pos + suffix.length, options, filter: false }
}
