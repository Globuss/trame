import * as ui from '@/components/ui/notebook'
import { useMemo, useState, useSyncExternalStore } from 'react'
import {
  ArrowLeft,
  ArrowUpRight,
  Copy,
  Database,
  Download,
  X,
  FunctionSquare,
  Search,
} from 'lucide-react'
import type { Cell, RevisionInput } from '@trame/domain'
import { Select } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import { type Session } from '@/lib/session'
import { ColumnProfile } from './ColumnProfile'
import { exportRegistry } from '@/lib/registry-export'
import { types } from '@/lib/templates'
import { asTable } from '@/lib/tabular'
import { DataTable } from './table/DataTable'
import { Glyph, IconButton, download } from './Common'

type Selection = { cellId: string; revision?: number }
const timestamp = new Intl.DateTimeFormat('fr-FR', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})
function date(iso: string) {
  return timestamp.format(new Date(iso))
}

export function Explorer({
  session,
  initialId,
  close,
  jump,
  query,
  useFunction,
  copy,
}: {
  session: Session
  initialId?: string
  close: () => void
  jump: (id: string) => void
  query: (cell: Cell, revision?: number) => void
  useFunction: (cell: Cell, name: string) => void
  copy: (name: string, rows: Record<string, unknown>[]) => void
}) {
  const { doc, results, running, interactive } = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
  )
  const [filter, setFilter] = useState('')
  const term = filter.trim().toLowerCase()
  const { registry } = session
  const cells = doc.cells.filter((c) => c.type !== 'markdown')
  const functions = cells.flatMap((c) => {
    const out = results[c.id]
    if (!out || out.error || out.stale) return []
    return (out.functions ?? [])
      .filter((fn) => [fn.name, fn.signature, c.name].some((v) => v.toLowerCase().includes(term)))
      .map((fn) => ({ fn, c }))
  })
  const matches = cells.filter((c) =>
    [c.name, types[c.type], c.engine ?? ''].some((v) => v.toLowerCase().includes(term)),
  )
  const [selected, select] = useState<Selection | undefined>(
    initialId ? { cellId: initialId } : undefined,
  )
  const cell = cells.find((c) => c.id === selected?.cellId)
  const selectedId = selected?.cellId
  const history = useMemo(
    () => (selectedId ? registry.history(selectedId) : []),
    [registry, registry.generation, selectedId],
  )
  const choices = useMemo(
    () =>
      history.map((r) => ({
        value: String(r.revision),
        label: 'Version ' + r.revision + ' du ' + date(r.at),
      })),
    [history],
  )
  const current = selected && results[selected.cellId]
  const version = selected?.revision ? history.find((r) => r.revision === selected.revision) : history[0]
  const valid = !!version && current?.revision === version.revision && !current.stale && !current.error
  const value = useMemo(
    () => (valid ? current?.value : version?.value),
    [valid, current, version?.cellId, version?.revision, version?.available, registry],
  )
  const rows = useMemo(() => asTable(value), [value])
  const preview = useMemo(
    () => (value !== undefined && !rows ? JSON.stringify(value) : ''),
    [value, rows],
  )
  const summaries = useMemo(
    () => (selectedId ? null : new Map(doc.cells.map((c) => [c.id, registry.latest(c.id)]))),
    [registry, registry.generation, selectedId],
  )
  const fixed = !!selected?.revision || !valid
  const canQuery =
    cell && (fixed ? version?.available && version.tabular && !version.parquet && !cell.parquet : valid)
  const showInput = (input: RevisionInput) => {
    const source = registry.get(input.cellId, input.revision)
    return (
      <button
        key={input.cellId + ':' + input.revision}
        disabled={!source}
        className={ui.registryItem}
        onClick={() => select(input)}
      >
        {source && <Glyph type={source.type} />}
        <span>{source?.name ?? cells.find((c) => c.id === input.cellId)?.name ?? 'Entrée'}</span>
        <code>v{input.revision}</code>
        <small>{source ? 'Consulter' : 'Expirée'}</small>
      </button>
    )
  }
  return (
    <div
      className={ui.inspector + ' ' + '[&_table]:border [&_:is(td,th)]:max-w-44! [&_:is(td,th)]:px-2!'}
    >
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2">
          <Database size={16} />
          Variables et fonctions
        </h2>
        <IconButton label="Fermer le panneau" onClick={close}>
          <X />
        </IconButton>
      </div>
      {!selected ? (
        <>
          <p>
            Chaque cellule publie un résultat sous son nom. Tapez <kbd>@</kbd> dans une cellule pour le
            réutiliser.
          </p>
          {interactive && <p>Les variables internes des moteurs ne figurent pas dans cette liste.</p>}
          <label className="flex items-center gap-2 rounded-md border bg-background px-2.5 py-2 focus-within:ring-2 focus-within:ring-ring/40">
            <Search className="size-4 text-muted-foreground" />
            <input
              type="search"
              aria-label="Filtrer les variables et fonctions"
              autoComplete="off"
              className="min-w-0 flex-1 outline-none"
              placeholder="Nom, fonction ou langage…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </label>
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
                  className={ui.registryItem}
                  onClick={() => select({ cellId: c.id })}
                >
                  <FunctionSquare className="size-4 text-primary" />
                  <span>
                    <span className="font-mono">{fn.signature}</span>
                    <small>Fonction Python de {c.name}</small>
                  </span>
                  <code>v{results[c.id].revision}</code>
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
            const latest = summaries?.get(c.id)
            return (
              <button className={ui.registryItem} key={c.id} onClick={() => select({ cellId: c.id })}>
                <Glyph type={c.type} />
                <span>
                  {c.name}
                  <small>
                    {c.parquet ? 'Aperçu Parquet' : c.engine === 'duckdb' ? 'DuckDB' : types[c.type]}{' '}
                    <span className="ml-2">
                      {result?.error
                        ? 'En erreur'
                        : result?.stale
                          ? 'À relancer'
                          : !result
                            ? 'À exécuter'
                            : result.functions?.length
                              ? result.functions.map((fn) => fn.name + '()').join(', ')
                              : (latest?.summary ?? 'Disponible')}
                    </span>
                  </small>
                </span>
                {latest && <code>v{latest.revision}</code>}
              </button>
            )
          })}
          <details className="mt-5 space-y-3 border-t pt-4 text-xs text-muted-foreground">
            <Summary className="text-ui text-foreground">Historique et métadonnées</Summary>
            <p>
              Le fichier JSON contient les noms, les dates et les liens entre versions, y compris pour
              les cellules supprimées encore en mémoire. Les valeurs et le code en sont exclus.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                download(exportRegistry(registry), 'trame-registre.json', 'application/json')
              }
            >
              <Download /> Exporter les métadonnées
            </Button>
          </details>
        </>
      ) : (
        <>
          <Button className="my-3" size="sm" variant="ghost" onClick={() => select(undefined)}>
            <ArrowLeft /> Toutes les variables
          </Button>
          <div className="flex items-center justify-between gap-2">
            <b className="text-sm">{version?.name ?? cell?.name ?? 'Cellule supprimée'}</b>
            {cell && (
              <IconButton label="Aller à la cellule" onClick={() => jump(cell.id)}>
                <ArrowUpRight />
              </IconButton>
            )}
          </div>
          {!!history.length && (
            <Select
              className="mt-3"
              label="Version du résultat"
              value={String(selected.revision ?? '')}
              onValueChange={(value) =>
                select({ cellId: selected.cellId, revision: Number(value) || undefined })
              }
              options={[
                { value: '', label: 'Dernier résultat (v' + history[0].revision + ')' },
                ...choices,
                ...(!version
                  ? [{ value: String(selected.revision), label: 'Version expirée', disabled: true }]
                  : []),
              ]}
            />
          )}
          {!version ? (
            <p>
              {selected.revision
                ? 'Cette version a expiré.'
                : 'Aucune version disponible. Exécutez cette cellule pour enregistrer son résultat.'}
            </p>
          ) : (
            <>
              <p>
                {version.parquet
                  ? 'Aperçu Parquet'
                  : version.engine === 'duckdb'
                    ? 'SQL avec DuckDB'
                    : types[version.type]}{' '}
                <time className="ml-2" dateTime={version.at}>
                  {date(version.at)}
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
                  Vous consultez une ancienne version. Le résultat actif reste inchangé.
                </div>
              )}
              {!!version.functions.length && (
                <>
                  <h3>Fonctions Python</h3>
                  {version.functions.map((fn) => (
                    <div
                      key={fn.name}
                      className="mb-2.5 [&_code]:text-xs [&_code]:text-primary [&_p]:mt-1 [&_p]:text-muted-foreground"
                    >
                      <code>{fn.signature}</code>
                      {fn.documentation && <p>{fn.documentation}</p>}
                      {cell && valid && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="mt-2"
                          disabled={!!running}
                          onClick={() => useFunction(cell, fn.name)}
                        >
                          Utiliser en TypeScript
                        </Button>
                      )}
                    </div>
                  ))}
                </>
              )}
              {value === undefined ? (
                <p>
                  Cette valeur a dépassé la capacité de l’historique. Seules ses métadonnées restent
                  disponibles.
                </p>
              ) : (
                (value !== null || !version.functions.length) && (
                  <>
                    <h3>{version.summary}</h3>
                    {!!rows?.length && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {cell && canQuery && (
                          <Button
                            size="sm"
                            disabled={!!running}
                            onClick={() => query(cell, fixed ? version.revision : undefined)}
                          >
                            <Database />{' '}
                            {fixed
                              ? 'Interroger la v' + version.revision + ' en SQL'
                              : 'Interroger en SQL'}
                          </Button>
                        )}
                        {fixed && version.parquet && (
                          <span className={ui.muted}>
                            Seul l’aperçu est conservé. Pour le fichier complet, choisissez le dernier
                            résultat.
                          </span>
                        )}
                        {fixed && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!!running}
                              onClick={() => copy(version.name + '_v' + version.revision, rows)}
                            >
                              <Copy /> {version.parquet ? 'Copier l’aperçu' : 'Copier dans le carnet'}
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
                          name={
                            version.name + (version.parquet ? '_apercu' : '') + '_v' + version.revision
                          }
                        />
                        {!!rows.length && (
                          <ColumnProfile
                            key={version.cellId + ':' + version.revision}
                            rows={rows}
                            preview={!!version.parquet}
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
                  <h3>Versions utilisées</h3>
                  {version.inputs.map(showInput)}
                </>
              )}
              {version.interactive && (
                <p>Les variables implicites du moteur interactif ne sont pas suivies.</p>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}
