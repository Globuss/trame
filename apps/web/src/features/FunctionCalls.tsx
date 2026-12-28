import type { RevisionCall, RevisionRegistry } from '@trame/domain'
import { types } from '@/lib/templates'

const labels = {
  number: 'nombre',
  boolean: 'booléen',
  string: 'texte',
  object: 'objet',
  array: 'liste',
  null: 'null',
  more: 'autres arguments',
}

export function FunctionCalls({
  calls,
  registry,
}: {
  calls: RevisionCall[]
  registry: RevisionRegistry
}) {
  return (
    <section>
      <h3>Appels de fonctions</h3>
      {!calls.length ? (
        <p>Aucune fonction liée appelée avec succès.</p>
      ) : (
        <>
          {calls.map((call) => {
            const source = registry.get(call.cellId, call.revision)
            return (
              <div key={call.alias} className="mb-3 space-y-1 text-xs text-subtle">
                <div className="flex items-baseline justify-between gap-2">
                  <code className="wrap-anywhere text-primary">{call.alias}()</code>
                  <span className="shrink-0 tabular-nums">
                    {call.count.toLocaleString('fr-FR')} {call.count === 1 ? 'appel' : 'appels'}
                  </span>
                </div>
                <p>
                  {source ? types[source.type] + ' dans ' + source.name : 'Source expirée'} (v
                  {call.revision})
                  {call.alias !== call.name && !call.alias.endsWith('.' + call.name)
                    ? ', fonction ' + call.name
                    : ''}
                </p>
                <p>
                  {call.arguments.length
                    ? 'Entrées (' + call.arguments.map((kind) => labels[kind]).join(', ') + ')'
                    : 'Sans argument'}
                  , retour de type {labels[call.result]}.
                </p>
              </div>
            )
          })}
          <p className="text-xs text-subtle">
            Seuls les types du dernier appel réussi sont conservés dans cette trace.
          </p>
        </>
      )}
    </section>
  )
}
