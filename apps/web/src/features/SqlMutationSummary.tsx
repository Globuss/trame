import type { Revision } from '@trame/domain'
import { tableNumber } from './table/presentation'

type Mutation = NonNullable<Revision['mutation']>

const labels = {
  INSERT: 'Ajout',
  UPDATE: 'Mise à jour',
  DELETE: 'Suppression',
}

export function SqlMutationSummary({ mutation, reading }: { mutation: Mutation; reading?: boolean }) {
  const { operation, tableName, previousRevision, revision, rows } = mutation
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-ui text-subtle tabular-nums">
      {reading ? (
        <span>{labels[operation]} dans</span>
      ) : (
        <code className="rounded bg-active px-1.5 py-0.5 text-xs font-medium text-primary">
          {operation}
        </code>
      )}
      <code className="wrap-anywhere text-heading">{tableName}</code>
      <span className="whitespace-nowrap">
        du résultat n° {previousRevision} au n° {revision}
      </span>
      <span className="text-xs text-muted-foreground">
        {tableNumber(rows)} ligne{rows > 1 ? 's' : ''} au total
      </span>
    </div>
  )
}
