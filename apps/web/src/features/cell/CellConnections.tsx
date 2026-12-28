import * as ui from '@/components/ui/notebook'
import { types } from '@/lib/templates'
import { ChevronRight, FunctionSquare, GitFork, X } from 'lucide-react'
import { SqlSources } from './SqlSources'
import { IconButton } from '../Common'
import type { CellViewState } from './useCellView'

export function LinkedFunctions({ view }: { view: CellViewState }) {
  const { cell, doc, results, actions } = view
  return cell.bindings?.map((binding) => {
    const origin = doc.cells.find((c) => c.id === binding.cellId)!
    const output = results[binding.cellId]
    const fn = output?.functions?.find((f) => f.name === binding.name)
    return (
      <div key={binding.alias} className={ui.fnRow}>
        <button
          onClick={() => actions.explore(origin.id)}
          title={fn ? [fn.signature, fn.documentation].filter(Boolean).join('\n') : 'Voir la fonction'}
        >
          <FunctionSquare size={15} />
          <code>
            {origin.type === 'rust'
              ? binding.alias + (fn?.signature.slice(binding.name.length) || '()')
              : binding.alias === binding.name
                ? (fn?.signature ?? binding.name)
                : binding.alias + ' ← ' + binding.name}
          </code>
          <span>
            {types[origin.type]} ({origin.name}){output?.revision && ' v' + output.revision}
            {output?.stale ? ', à relancer' : !fn && output ? ', indisponible' : ''}
          </span>
        </button>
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
  return (
    <div className="flex items-center border-t">
      <button
        className="flex min-w-0 flex-1 items-center gap-2 px-4 py-2 text-left text-xs wrap-anywhere text-muted-foreground transition-colors hover:bg-paper focus-visible:bg-paper focus-visible:-outline-offset-2 [&_span]:font-mono [&_span]:text-subtle"
        onClick={actions.trace}
      >
        <GitFork size={13} />
        {inputs ? (
          <>
            Calculé à partir de <span className="truncate">{inputs}</span>
          </>
        ) : (
          <>
            Utilisé par <span className="truncate">{consumers.map((c) => c.name).join(', ')}</span>
          </>
        )}
        <ChevronRight className="ml-auto shrink-0 text-muted-foreground" size={14} />
      </button>
      {cell.type === 'sql' && inputs && <SqlSources view={view} />}
    </div>
  )
}
