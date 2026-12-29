import { readable, columnLabels } from './labels'
import { tableNumber } from './table/presentation'
import { columnsOf, isSqlPreview } from '@/lib/sql-query'
import { useState } from 'react'
import { ArrowLeft, Printer } from 'lucide-react'
import { parseParameter, type Cell, type Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { type Outputs, describeValue } from '@/lib/dynamic'
import { executionBlocks } from '@/lib/executionPlan'
import { chartConfig } from '@/lib/session'
import { asTable } from '@/lib/tabular'
import { Note } from './OutputView'
import { Plot } from './Plot'
import { SqlMutationSummary } from './SqlMutationSummary'
import { QualityResult, QualitySummary } from './quality/QualityResult'

function reportable(cell: Cell, results: Outputs) {
  if (cell.type === 'data') return false
  if (cell.type === 'markdown') return !!cell.source.trim()
  if (cell.type === 'parameter') return true
  const output = results[cell.id]
  return !!output && !output.stale && !output.error && output.value != null
}

function displayText(v: unknown) {
  if (typeof v === 'number') return tableNumber(v)
  if (typeof v === 'boolean' || v == null) return describeValue(v)
  const text = typeof v === 'string' ? v : JSON.stringify(v)
  return text.length > 3000 ? text.slice(0, 3000) + '… (extrait)' : text
}

function Content({ cell, doc, results }: { cell: Cell; doc: Notebook; results: Outputs }) {
  if (cell.type === 'markdown')
    return <Note source={cell.source} images={cell.images} doc={doc} results={results} />
  if (cell.type === 'parameter') {
    const param = parseParameter(cell.source)
    return (
      <p className="text-sm text-subtle">
        {param.label} <strong className="ml-2">{displayText(param.value)}</strong>
      </p>
    )
  }
  if (cell.type === 'quality')
    return (
      <div className="break-inside-avoid">
        <h2 className="mb-2 font-semibold">{readable(cell.name)}</h2>
        <div className="rounded-lg border">
          <QualityResult
            cell={cell}
            output={results[cell.id]}
            sourceName={doc.cells.find((c) => c.id === cell.dependsOn[0])?.name}
          />
        </div>
      </div>
    )
  const { value, mutation } = results[cell.id]
  const preview = isSqlPreview(cell, results[cell.id])
  const rows = asTable(value)
  if (cell.type === 'chart' && rows?.length)
    return (
      <div className="break-inside-avoid rounded-lg border">
        <Plot config={chartConfig(cell)} rows={rows} />
      </div>
    )
  const keys = rows ? columnsOf(rows) : []
  const columns = keys.slice(0, 8)
  const labels = columnLabels(columns)
  return (
    <div className="space-y-2">
      <h2 className="break-after-avoid font-semibold first-letter:uppercase">{readable(cell.name)}</h2>
      {mutation?.writerId === cell.id ? (
        <SqlMutationSummary mutation={mutation} reading />
      ) : !rows ? (
        <p className="whitespace-pre-wrap">{displayText(value)}</p>
      ) : !rows.length ? (
        <p>Aucun résultat.</p>
      ) : (
        <>
          {(preview || rows.length > 50 || keys.length > columns.length) && (
            <p className="text-xs text-muted-foreground">
              {preview ? 'Aperçu de la vue DuckDB' : 'Extrait du résultat'} ({Math.min(50, rows.length)}{' '}
              ligne{rows.length > 1 ? 's' : ''}
              {!preview && ' sur ' + rows.length}, {columns.length} colonne
              {columns.length > 1 ? 's' : ''}
              {keys.length > columns.length && ' sur ' + keys.length}).
            </p>
          )}
          <table className="w-full table-fixed text-left text-xs tabular-nums [&_tr]:break-inside-avoid [&_:is(td,th)]:border-b [&_:is(td,th)]:p-2 [&_:is(td,th)]:align-top">
            <thead className="bg-paper">
              <tr>
                {columns.map(({ name, kind }, index) => (
                  <th key={name} scope="col" className={kind === 'Nombre' ? 'text-right' : undefined}>
                    {labels[index]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 50).map((r, i) => (
                <tr key={i}>
                  {columns.map(({ name, kind }) => (
                    <td key={name} className={kind === 'Nombre' ? 'text-right' : undefined}>
                      {displayText(Object.hasOwn(r, name) ? r[name] : null)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}

export function Report({ doc, results, close }: { doc: Notebook; results: Outputs; close: () => void }) {
  const [excluded, setExcluded] = useState<Set<string>>(new Set())
  const blocks = executionBlocks(doc)
  const cells = doc.cells.filter((c) => !blocks.has(c.id) && reportable(c, results))
  const unavailable = doc.cells.some(
    (c) =>
      !blocks.has(c.id) &&
      !['data', 'markdown', 'parameter'].includes(c.type) &&
      (!results[c.id] || results[c.id].error || results[c.id].stale),
  )
  return (
    <div className="h-dvh overflow-auto bg-paper animate-in fade-in duration-200 print:animate-none print:h-auto print:overflow-visible print:bg-background">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b bg-background px-5 py-3 print:hidden">
        <Button autoFocus variant="ghost" onClick={close}>
          <ArrowLeft /> Retour
        </Button>
        <h1 className="text-sm font-semibold">Aperçu du rapport</h1>
        <Button disabled={!cells.some((c) => !excluded.has(c.id))} onClick={() => window.print()}>
          <Printer />
          Imprimer ou enregistrer en PDF
        </Button>
      </header>
      <div className="mx-auto my-6 max-w-3xl space-y-3 px-5 text-ui text-subtle print:hidden">
        <p>
          Décochez les sections à masquer. Les notes peuvent citer des données. Dans la fenêtre
          d’impression, choisissez « Enregistrer au format PDF ».
        </p>
        {unavailable && (
          <p role="status" className="text-warning">
            Des calculs sont manquants, en erreur ou à relancer. Leurs résultats sont exclus du rapport.
          </p>
        )}
        {!cells.length && <p>Ajoutez une note ou exécutez un calcul pour créer votre rapport.</p>}
      </div>
      <main className="mx-auto mb-12 max-w-3xl space-y-6 bg-background p-6 wrap-anywhere shadow-sm sm:p-12 print:m-0 print:max-w-none print:p-0 print:shadow-none">
        <p className="border-b pb-4 font-semibold text-3xl tracking-tight">
          {doc.title || 'Sans titre'}
        </p>
        <QualitySummary
          cells={doc.cells.filter((c) => !blocks.has(c.id) && !excluded.has(c.id))}
          results={results}
        />
        {cells.map((c) => (
          <section key={c.id} className={excluded.has(c.id) ? 'print:hidden' : ''}>
            <label className="mb-2 flex w-fit cursor-pointer items-center gap-2 font-mono text-xs text-muted-foreground print:hidden">
              <input
                type="checkbox"
                checked={!excluded.has(c.id)}
                onChange={(event) => {
                  const next = new Set(excluded)
                  if (event.target.checked) next.delete(c.id)
                  else next.add(c.id)
                  setExcluded(next)
                }}
              />
              {c.name}
            </label>
            {!excluded.has(c.id) && <Content cell={c} doc={doc} results={results} />}
          </section>
        ))}
      </main>
    </div>
  )
}
