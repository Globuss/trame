import { ResourceDetails, TransferDetails } from './ResourceDetails'
import { FunctionCalls } from './FunctionCalls'
import * as ui from '@/components/ui/notebook'
import {
  Fragment,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { ArrowLeft, ArrowUpRight, Copy, Database, ChevronRight, List, Search } from 'lucide-react'
import { linkedLabel, type Cell, type RevisionInput } from '@trame/domain'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { type Session } from '@/lib/session'
import { ColumnProfile } from './ColumnProfile'
import { types } from '@/lib/templates'
import { asTable } from '@/lib/tabular'
import { isQueryVersion, isSqlPreview, sqlVersionDate } from '@/lib/sql-query'
import { DataTable } from './table/DataTable'
import { Glyph, IconButton } from './Common'
import { PanelFrame } from './PanelFrame'
import { ExplorerList } from './ExplorerList'
import { useExplorerNavigation } from './useExplorerNavigation'
import { versionChoice } from './SqlVersionField'
import { SqlMutationSummary } from './SqlMutationSummary'

export function Explorer({
  session,
  initialId,
  close,
  jump,
  query,
  insertCall,
  copy,
}: {
  session: Session
  initialId?: string
  close: () => void
  jump: (id: string) => void
  query: (cell: Cell, revision?: number) => void
  insertCall: (cell: Cell, name: string) => void
  copy: (name: string, rows: Record<string, unknown>[]) => void
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const { doc, results, running } = state
  const { registry } = session
  const { selected, parent, bodyRef, backRef, prefix, visit, back, changeRevision } =
    useExplorerNavigation(initialId)
  const [filter, setFilter] = useState('')
  const term = useDeferredValue(filter.trim().toLowerCase())
  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0
  }, [term, bodyRef])
  const cells = doc.cells
  const parentName = parent && cells.find((c) => c.id === parent.cellId)?.name
  const cell = selected && cells.find((c) => c.id === selected.cellId && c.type !== 'markdown')
  const selectedId = selected?.cellId
  const history = useMemo(
    () => (selectedId ? registry.history(selectedId) : []),
    [registry, registry.generation, selectedId],
  )
  const choices = useMemo(() => history.map(versionChoice), [history])
  const current = selected && results[selected.cellId]
  const versionIndex = selected?.revision
    ? history.findIndex((r) => r.revision === selected.revision)
    : 0
  const version = history[versionIndex]
  const mutation = version?.mutation
  const receipt = !!mutation && mutation.writerId === version?.cellId
  const valid = !!version && current?.revision === version.revision && !current.stale && !current.error
  // biome-ignore lint/correctness/useExhaustiveDependencies: lire version.value dans les dépendances décoderait le tableau à chaque rendu.
  const value = useMemo(
    () => (valid ? current?.value : version?.value),
    [valid, current, version?.cellId, version?.revision, version?.available, registry],
  )
  const rows = useMemo(() => asTable(value), [value])
  const preview = useMemo(
    () => (value !== undefined && !rows ? JSON.stringify(value) : ''),
    [value, rows],
  )
  const fixed = !!selected?.revision || !valid
  const format = version?.view ? 'de la vue DuckDB' : linkedLabel(version)
  const canQuery = cell && (fixed ? isQueryVersion(version) && !isSqlPreview(cell) : valid)
  const showInput = (input: RevisionInput, context?: { label: string; name: string }) => {
    const source = registry.get(input.cellId, input.revision)
    return (
      <button
        key={input.cellId + ':' + input.revision}
        id={prefix + '-input-' + input.cellId + ':' + input.revision}
        disabled={!source}
        className={ui.registryItem}
        onClick={(event) => visit(input, event.currentTarget)}
      >
        {source && <Glyph type={source.type} />}
        <span>
          {context && <small>{context.label}</small>}
          {source?.name ?? context?.name ?? cells.find((c) => c.id === input.cellId)?.name ?? 'Entrée'}
        </span>
        <small>
          {source?.view ? 'Vue relue' : 'Résultat'} n° {input.revision}
        </small>
        {source ? (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        ) : (
          <small>Expiré</small>
        )}
      </button>
    )
  }
  return (
    <PanelFrame
      title="Variables et fonctions"
      icon={Database}
      close={close}
      bodyRef={bodyRef}
      bodyClass={ui.inspector + ' [&_table]:border [&_:is(td,th)]:max-w-44! [&_:is(td,th)]:px-2!'}
      toolbar={
        selected ? (
          <div className="flex items-center justify-between gap-2">
            <Button
              ref={backRef}
              size="sm"
              variant="outline"
              className="min-w-0 shrink text-primary"
              onClick={() => back()}
            >
              <ArrowLeft />
              <span className="truncate">
                {parent ? 'Retour à ' + (parentName ?? 'la source') : 'Retour aux variables'}
              </span>
            </Button>
            {parent && (
              <Button
                size="sm"
                variant="ghost"
                aria-label="Liste des variables et fonctions"
                onClick={() => back(0)}
              >
                <List /> Liste
              </Button>
            )}
          </div>
        ) : (
          <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-ui focus-within:ring-2 focus-within:ring-ring/40">
            <Search className="size-4 text-muted-foreground" />
            <input
              type="search"
              aria-label="Filtrer les variables et fonctions"
              autoComplete="off"
              className="min-w-0 flex-1 outline-none max-sm:text-base"
              placeholder="Nom, fonction ou langage…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
        )
      }
    >
      {!selected ? (
        <ExplorerList state={state} registry={registry} term={term} visit={visit} prefix={prefix} />
      ) : (
        <>
          <div className="mt-4 flex items-center justify-between gap-2">
            <b className="min-w-0 font-mono text-sm">
              {version?.name ?? cell?.name ?? 'Cellule supprimée'}
            </b>
            {cell && (
              <IconButton label="Aller à la cellule" onClick={() => jump(cell.id)}>
                <ArrowUpRight />
              </IconButton>
            )}
          </div>
          {!!history.length && (
            <Select
              className="mt-3"
              label="Historique des résultats"
              value={String(selected.revision ?? '')}
              onValueChange={(value) => changeRevision(Number(value) || undefined)}
              options={[
                { value: '', label: 'Dernier résultat (n° ' + history[0].revision + ')' },
                ...choices,
                ...(!version
                  ? [{ value: String(selected.revision), label: 'Résultat expiré', disabled: true }]
                  : []),
              ]}
            />
          )}
          {version?.lake && !version.transfer?.lake && (
            <p className="mt-2 text-xs text-subtle">
              {version.lake.previousVersion
                ? 'Table utilisée aux versions ' + version.lake.previousVersion + ' et '
                : 'Table utilisée en version '}
              {version.lake.version}
            </p>
          )}
          {!version ? (
            <p>
              {selected.revision
                ? 'Ce résultat a expiré.'
                : 'Exécutez la cellule pour voir son premier résultat.'}
            </p>
          ) : (
            <>
              <p>
                {format
                  ? 'Aperçu ' + format
                  : version.engine === 'duckdb'
                    ? 'SQL avec DuckDB'
                    : types[version.type]}{' '}
                <time className="ml-2" dateTime={version.at}>
                  {sqlVersionDate.format(new Date(version.at))}
                </time>
                <br />
                {version.ms} ms{' '}
                <span className="ml-2">
                  {version.bytes.toLocaleString('fr-FR')} octet{version.bytes > 1 ? 's' : ''}
                </span>
                {version.runner && (
                  <span className="ml-2" title={version.runner.version}>
                    Podman ({version.runner.id}, {version.runner.version.slice(0, 8)})
                  </span>
                )}
                {version.interactive && <span className="ml-2">Mode interactif</span>}
              </p>
              {!valid && (
                <div className="mr-1 text-xs text-warning @max-[545px]:text-caption">
                  Vous consultez un ancien résultat. Le calcul actuel reste inchangé.
                </div>
              )}
              <ResourceDetails
                key={version.cellId + ':' + version.revision}
                version={version}
                previous={history[versionIndex + 1]}
              />
              {version.calls && <FunctionCalls calls={version.calls} registry={registry} />}
              {mutation && (
                <div className="my-3 space-y-1">
                  <SqlMutationSummary mutation={mutation} />
                  {receipt
                    ? showInput(
                        { cellId: mutation.tableId, revision: mutation.revision },
                        { label: 'Table après modification', name: mutation.tableName },
                      )
                    : showInput(
                        { cellId: mutation.writerId, revision: mutation.writerRevision },
                        { label: 'Modification par la cellule', name: mutation.writerName },
                      )}
                </div>
              )}
              {!!version.functions.length && (
                <>
                  <h3>Fonctions {types[version.type]}</h3>
                  {valid && current?.publication && (
                    <p>
                      Les appels utilisent les imports et les variables actuelles de la session Python.
                      Le numéro du résultat identifie la définition de la fonction.
                    </p>
                  )}
                  {version.functions.map((fn) => (
                    <div
                      key={fn.name}
                      className="mb-2.5 [&_code]:text-xs [&_code]:text-primary [&_p]:mt-1 [&_p]:text-muted-foreground"
                    >
                      <code>
                        {version.type === 'rust' && version.name + '.'}
                        {fn.signature}
                      </code>
                      {fn.documentation && <p>{fn.documentation}</p>}
                      {cell &&
                        valid &&
                        (current?.publication &&
                        !current.functions?.some((active) => active.name === fn.name) ? (
                          <p>Cette fonction a été remplacée dans la session Python.</p>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            className="mt-2"
                            disabled={!!running}
                            onClick={() => insertCall(cell, fn.name)}
                          >
                            Utiliser en TypeScript
                          </Button>
                        ))}
                    </div>
                  ))}
                </>
              )}
              {receipt ? null : value === undefined ? (
                <p>
                  Cette valeur a dépassé la capacité de l’historique. Seules ses métadonnées restent
                  disponibles.
                </p>
              ) : (
                (value !== null || !version.functions.length) && (
                  <>
                    {!mutation && <h3>{version.summary}</h3>}
                    {rows && !!(rows.length || version.emptySchema) && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {cell && canQuery && (
                          <Button
                            size="sm"
                            disabled={!!running}
                            onClick={() => query(cell, fixed ? version.revision : undefined)}
                          >
                            <Database />{' '}
                            {fixed
                              ? 'Interroger le résultat n° ' + version.revision + ' en SQL'
                              : 'Interroger en SQL'}
                          </Button>
                        )}
                        {version.view && (
                          <span className={ui.muted}>
                            {fixed
                              ? 'Seul l’aperçu de cette exécution est conservé. Pour interroger la vue entière, utilisez son résultat actuel.'
                              : 'DuckDB interroge la vue entière. Les statistiques et le téléchargement portent sur l’aperçu.'}
                          </span>
                        )}
                        {fixed && format && !version.view && (
                          <span className={ui.muted}>
                            Seul l’aperçu est conservé. Pour le fichier complet, choisissez le dernier
                            résultat.
                          </span>
                        )}
                        {fixed && !!rows.length && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!!running}
                              onClick={() =>
                                copy(
                                  version.name +
                                    (version.view ? '_apercu' : '') +
                                    '_v' +
                                    version.revision,
                                  rows,
                                )
                              }
                            >
                              <Copy /> {format ? 'Copier l’aperçu' : 'Copier dans le carnet'}
                            </Button>
                            <span className={ui.muted}>
                              La copie devient un tableau indépendant, inclus dans les exports du carnet.
                            </span>
                          </>
                        )}
                      </div>
                    )}
                    {rows ? (
                      <>
                        <DataTable
                          key={version.cellId + ':' + version.revision}
                          rows={rows}
                          preview={format}
                          name={version.name + (format ? '_apercu' : '') + '_v' + version.revision}
                        />
                        {!!rows.length && (
                          <ColumnProfile
                            key={version.cellId + ':' + version.revision}
                            rows={rows}
                            preview={format}
                          />
                        )}
                      </>
                    ) : (
                      <pre className={ui.queryPreview}>
                        {preview.length > 1500 ? preview.slice(0, 1500) + '…' : preview}
                      </pre>
                    )}
                  </>
                )
              )}
              {!!version.inputs.length && (
                <>
                  <h3>Résultats utilisés</h3>
                  {version.inputs.map((input) => {
                    const transfer =
                      version.transfer?.cellId === input.cellId &&
                      version.transfer.revision === input.revision
                        ? version.transfer
                        : undefined
                    return (
                      <Fragment key={input.cellId + ':' + input.revision}>
                        {showInput(input)}
                        {transfer && (
                          <TransferDetails
                            key={version.cellId + ':' + version.revision}
                            transfer={transfer}
                          />
                        )}
                      </Fragment>
                    )
                  })}
                </>
              )}
              {version.interactive && (
                <p>Les variables implicites du moteur interactif ne sont pas suivies.</p>
              )}
            </>
          )}
        </>
      )}
    </PanelFrame>
  )
}
