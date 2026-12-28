import { useState } from 'react'
import { ArrowLeft, ArrowUpRight, Copy, Database, Download, X } from 'lucide-react'
import type { Cell, RevisionInput } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { type Session } from '@/lib/session'
import { columnsOf } from '@/lib/sql-query'
import { exportRegistry } from '@/lib/registry-export'
import { types } from '@/lib/templates'
import { asTable } from '@/lib/tabular'
import { DataTable, Glyph, IconButton, download } from './Common'
import './explorer.css'

type Selection = { cellId: string; revision?: number }
function date(iso: string) {
  return new Date(iso).toLocaleString('fr-FR', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

export function Explorer({
  session,
  initialId,
  close,
  jump,
  query,
  copy,
}: {
  session: Session
  initialId?: string
  close: () => void
  jump: (id: string) => void
  query: (cell: Cell) => void
  copy: (name: string, rows: Record<string, unknown>[]) => void
}) {
  const { doc, results, running } = session.snapshot()
  const { registry } = session
  const cells = doc.cells.filter((c) => c.type !== 'markdown')
  const [selected, select] = useState<Selection | undefined>(
    initialId ? { cellId: initialId } : undefined,
  )
  const cell = cells.find((c) => c.id === selected?.cellId)
  const history = selected ? registry.history(selected.cellId) : []
  const current = selected && results[selected.cellId]
  const version = selected?.revision ? history.find((r) => r.revision === selected.revision) : history[0]
  const valid = !!version && current?.revision === version.revision && !current.stale && !current.error
  const value = valid ? current?.value : version?.value
  const rows = asTable(value)
  const preview = value !== undefined && !rows ? JSON.stringify(value) : ''
  const showInput = (input: RevisionInput) => {
    const source = registry.get(input.cellId, input.revision)
    return (
      <button
        key={input.cellId}
        disabled={!source}
        className="registry-item"
        onClick={() => select(input)}
      >
        {source && <Glyph type={source.type} />}
        <span>
          {source?.name ?? cells.find((c) => c.id === input.cellId)?.name ?? 'Entrée'} · v
          {input.revision}
        </span>
        <small>{source ? 'Consulter' : 'Expirée'}</small>
      </button>
    )
  }
  return (
    <div className="inspector registry">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2">
          <Database size={16} />
          Données et fonctions
        </h2>
        <IconButton label="Fermer le panneau" onClick={close}>
          <X />
        </IconButton>
      </div>
      {!selected ? (
        <>
          <p>Consultez les valeurs et leurs versions dans cet onglet.</p>
          {!cells.length && <p>Importez un tableau ou ajoutez un calcul pour commencer.</p>}
          {cells.map((c) => {
            const result = results[c.id]
            const latest = registry.latest(c.id)
            return (
              <button className="registry-item" key={c.id} onClick={() => select({ cellId: c.id })}>
                <Glyph type={c.type} />
                <span>
                  {c.name}
                  <small>
                    {c.parquet ? 'Aperçu Parquet' : c.engine === 'duckdb' ? 'DuckDB' : types[c.type]} ·{' '}
                    {result?.error
                      ? 'En erreur'
                      : result?.stale
                        ? 'À relancer'
                        : !result
                          ? 'À exécuter'
                          : result.functions?.length
                            ? result.functions.map((fn) => fn.name + '()').join(', ')
                            : (latest?.summary ?? 'Disponible')}
                  </small>
                </span>
                {latest && <code>v{latest.revision}</code>}
              </button>
            )
          })}
          <h3>Registre de la session</h3>
          <p>
            Le fichier JSON contient les noms, les dates et les liens entre versions, y compris pour les
            cellules supprimées encore en mémoire. Les valeurs et le code en sont exclus.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => download(exportRegistry(registry), 'trame-registre.json', 'application/json')}
          >
            <Download /> Exporter les métadonnées
          </Button>
        </>
      ) : (
        <>
          <Button className="my-3" size="sm" variant="ghost" onClick={() => select(undefined)}>
            <ArrowLeft /> Toutes les cellules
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
            <label className="form-field mt-3">
              Version du résultat
              <select
                value={selected.revision ?? ''}
                onChange={(e) =>
                  select({ cellId: selected.cellId, revision: Number(e.target.value) || undefined })
                }
              >
                <option value="">Dernière réussite · v{history[0].revision}</option>
                {history.map((r) => (
                  <option value={r.revision} key={r.revision}>
                    v{r.revision} · {date(r.at)}
                  </option>
                ))}
                {!version && <option value={selected.revision}>Version expirée</option>}
              </select>
            </label>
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
                  ? 'Parquet · aperçu'
                  : version.engine === 'duckdb'
                    ? 'SQL · DuckDB'
                    : types[version.type]}{' '}
                · {date(version.at)}
                <br />
                {version.ms} ms · {version.bytes.toLocaleString('fr-FR')} octets
                {version.interactive && ' · Mode interactif'}
              </p>
              {!valid && (
                <div className="stale">Version historique · le résultat actif reste inchangé.</div>
              )}
              {!!version.functions.length && (
                <>
                  <h3>Fonctions Python</h3>
                  {version.functions.map((fn) => (
                    <div key={fn.name} className="registry-fn">
                      <code>{fn.signature}</code>
                      {fn.documentation && <p>{fn.documentation}</p>}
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
                        {cell && valid && (
                          <Button size="sm" disabled={!!running} onClick={() => query(cell)}>
                            <Database /> Interroger en SQL
                          </Button>
                        )}
                        {!valid && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={!!running}
                              onClick={() => copy(version.name + '_v' + version.revision, rows)}
                            >
                              <Copy /> {version.parquet ? 'Copier l’aperçu' : 'Copier dans le carnet'}
                            </Button>
                            <span className="muted">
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
                          <details className="query-fields mt-3">
                            <summary>Colonnes et types</summary>
                            <dl>
                              {columnsOf(rows).map((c) => (
                                <div key={c.name}>
                                  <dt>{c.name}</dt>
                                  <dd>{c.kind}</dd>
                                </div>
                              ))}
                            </dl>
                          </details>
                        )}
                      </>
                    ) : (
                      <pre className="query-preview">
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
