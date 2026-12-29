import { linkedFormat, linkedLabel } from '@trame/domain'
import { memo, useMemo } from 'react'
import { ChevronRight, Download, FunctionSquare } from 'lucide-react'
import * as ui from '@/components/ui/notebook'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import type { Session } from '@/lib/session'
import { exportRegistry } from '@/lib/registry-export'
import { types } from '@/lib/templates'
import { Glyph, download } from './Common'
import type { useExplorerNavigation } from './useExplorerNavigation'

type Props = {
  state: ReturnType<Session['snapshot']>
  registry: Session['registry']
  term: string
} & Pick<ReturnType<typeof useExplorerNavigation>, 'visit' | 'prefix'>

export const ExplorerList = memo(function ExplorerList({ state, registry, term, visit, prefix }: Props) {
  const { doc, results, interactive } = state
  const cells = useMemo(() => doc.cells.filter((c) => c.type !== 'markdown'), [doc.cells])
  const summaries = useMemo(
    () => new Map(cells.map((c) => [c.id, registry.latest(c.id)])),
    [cells, registry, registry.generation],
  )
  const functions = cells.flatMap((c) => {
    const out = results[c.id]
    if (!out || out.error || out.stale) return []
    return (out.functions ?? [])
      .filter((fn) =>
        [c.name + '.' + fn.name, fn.signature, types[c.type]].some((v) =>
          v.toLowerCase().includes(term),
        ),
      )
      .map((fn) => ({ fn, c }))
  })
  const matches = cells.filter((c) =>
    [
      c.name,
      types[c.type],
      c.view || results[c.id]?.view ? 'Vue DuckDB' : (c.engine ?? linkedFormat(c) ?? ''),
    ].some((v) => v.toLowerCase().includes(term)),
  )
  return (
    <>
      <p>
        Tapez <kbd>@</kbd> dans une cellule pour y insérer un résultat.
      </p>
      {interactive && <p>Les variables internes des moteurs ne figurent pas dans cette liste.</p>}
      {!cells.length ? (
        <p>Importez un tableau ou ajoutez un calcul pour commencer.</p>
      ) : (
        !matches.length && !functions.length && <p>Aucun résultat pour cette recherche.</p>
      )}
      {!!functions.length && (
        <>
          <h3>
            {functions.length} fonction{functions.length > 1 ? 's' : ''}
          </h3>
          {functions.map(({ fn, c }) => (
            <button
              key={c.id + ':' + fn.name}
              id={prefix + '-function-' + c.id + ':' + fn.name}
              className={ui.registryItem}
              onClick={(event) => visit({ cellId: c.id }, event.currentTarget)}
            >
              <FunctionSquare className="size-4 text-primary" />
              <span>
                <span className="font-mono">{fn.signature}</span>
                <small>
                  Fonction {types[c.type]} de {c.name}
                </small>
              </span>
              <code>v{results[c.id].revision}</code>
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </>
      )}
      {!!matches.length && (
        <h3>
          Variables et tableaux <span className="ml-2">{matches.length}</span>
        </h3>
      )}
      {matches.map((c) => {
        const result = results[c.id]
        const latest = summaries.get(c.id)
        const format = linkedLabel(c)
        return (
          <button
            className={ui.registryItem}
            key={c.id}
            id={prefix + '-cell-' + c.id}
            onClick={(event) => visit({ cellId: c.id }, event.currentTarget)}
          >
            <Glyph type={c.type} />
            <span>
              {c.name}
              <small>
                {format
                  ? 'Aperçu ' + format
                  : c.view || result?.view
                    ? 'Vue DuckDB'
                    : c.engine === 'duckdb'
                      ? 'DuckDB'
                      : types[c.type]}{' '}
                <span className="ml-2">
                  {result?.error
                    ? 'En erreur'
                    : result?.stale
                      ? 'À relancer'
                      : !result
                        ? 'À exécuter'
                        : result.value === null && result.functions?.length
                          ? result.functions.map((fn) => fn.name + '()').join(', ')
                          : (latest?.summary ?? 'Disponible')}
                </span>
              </small>
            </span>
            {latest && <code>v{latest.revision}</code>}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          </button>
        )
      })}
      <details className="mt-5 space-y-3 border-t pt-4 text-xs text-muted-foreground">
        <Summary className="text-ui text-foreground">Historique et métadonnées</Summary>
        <p>
          Le fichier JSON contient les noms des cellules, les dates, les volumes et les liens entre
          versions, y compris pour les cellules supprimées encore en mémoire. Il exclut les valeurs, le
          code et les noms des colonnes.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => download(exportRegistry(registry), 'trame-registre.json', 'application/json')}
        >
          <Download /> Exporter les métadonnées
        </Button>
      </details>
    </>
  )
})
