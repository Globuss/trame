import * as ui from '@/components/ui/notebook'
import { types } from '@/lib/templates'
import { ArrowUpRight, ChevronRight, FunctionSquare, GitFork, X } from 'lucide-react'
import { SqlSources } from './SqlSources'
import { IconButton } from '../Common'
import type { CellViewState } from './useCellView'

export function LinkedFunctions({ view }: { view: CellViewState }) {
  const { cell, links, results, actions } = view
  return cell.bindings?.map((binding) => {
    const origin = links.byId.get(binding.cellId)!
    const output = results[binding.cellId]
    const fn = output?.functions?.find((f) => f.name === binding.name)
    return (
      <div key={binding.alias} className={ui.fnRow}>
        <button
          onClick={() => actions.explore(origin.id)}
          title={fn ? [fn.signature, fn.documentation].filter(Boolean).join('\n') : 'Voir la fonction'}
        >
          <FunctionSquare className="text-positive" size={15} />
          <code className="text-positive!">
            {origin.type === 'rust'
              ? binding.alias + (fn?.signature.slice(binding.name.length) || '()')
              : binding.alias === binding.name
                ? (fn?.signature ?? binding.name)
                : binding.alias + ' ← ' + binding.name}
          </code>
          <span>
            {types[origin.type]} ({origin.name}){output?.revision && ' v' + output.revision}
            {output?.publication && !output.stale && ', session interactive'}
            {output?.stale ? ', à relancer' : !fn && output ? ', indisponible' : ''}
          </span>
        </button>
        <IconButton label={'Voir la cellule ' + origin.name} onClick={() => actions.jump(origin.id)}>
          <ArrowUpRight />
        </IconButton>
        <IconButton label={'Délier ' + binding.alias} onClick={() => actions.unlink(binding)}>
          <X />
        </IconButton>
      </div>
    )
  })
}

export function DependencySummary({ view }: { view: CellViewState }) {
  const { cell, inputs, consumers, actions } = view
  if (cell.type === 'chart' || cell.type === 'markdown' || (!inputs && !consumers.length)) return null
  if (inputs) {
    const functions = new Set(cell.bindings?.map((fn) => fn.cellId))
    const sources = cell.dependsOn.filter((id) => !functions.has(id))
    if (!sources.length) return null
    return (
      <div className="flex items-center gap-1 border-t px-2.5 py-1 text-xs text-subtle">
        <button
          type="button"
          className="flex h-7 shrink-0 items-center gap-1.5 rounded px-1.5 transition-colors hover:bg-paper hover:text-heading"
          aria-label={'Voir les dépendances de ' + cell.name}
          onClick={actions.trace}
        >
          <GitFork aria-hidden="true" size={14} />
          <span className="@max-[545px]:sr-only">Entrées</span>
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overscroll-x-contain">
          {sources.map((id) => {
            const name = view.links.byId.get(id)?.name
            return (
              <button
                key={id}
                type="button"
                className="flex h-7 max-w-48 shrink-0 items-center gap-1 rounded px-1.5 font-mono text-primary transition-colors hover:bg-active focus-visible:-outline-offset-2"
                onClick={() => actions.jump(id)}
                aria-label={'Voir la cellule ' + name}
              >
                <span className="truncate">{name}</span>
                <ArrowUpRight aria-hidden="true" className="size-3 shrink-0" />
              </button>
            )
          })}
        </div>
        {cell.type === 'sql' && <SqlSources view={view} />}
      </div>
    )
  }
  return (
    <div className="flex items-center border-t">
      <button
        className="flex min-w-0 flex-1 items-center gap-2 px-4 py-2 text-left text-xs wrap-anywhere text-muted-foreground transition-colors hover:bg-paper focus-visible:bg-paper focus-visible:-outline-offset-2 [&_span]:font-mono [&_span]:text-subtle"
        onClick={actions.trace}
      >
        <GitFork size={13} />
        Utilisé par <span className="truncate">{consumers.map((c) => c.name).join(', ')}</span>
        <ChevronRight className="ml-auto shrink-0 text-muted-foreground" size={14} />
      </button>
    </div>
  )
}
