import * as ui from '@/components/ui/notebook'
import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowUpRight } from 'lucide-react'
import type { Cell, Notebook } from '@trame/domain'
import { asTable } from '@/lib/tabular'
import { chartConfig, type Output } from '@/lib/session'
import { interpolate, type Outputs, describeValue } from '@/lib/dynamic'
import { suggestChart } from '@/lib/templates'
import { DataTable } from './Common'
import { Plot } from './Plot'

export function Note({ source, doc, results }: { source: string; doc?: Notebook; results?: Outputs }) {
  return (
    <div className="overflow-auto print:overflow-visible [&>*+*]:mt-[0.65em] [&_:is(h1,h2,h3,h4,h5,h6)]:font-serif [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:leading-tight [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-tight [&_:is(h1,h2,h3,h4,h5,h6)]:text-foreground [&_h1]:text-[1.9em] [&_h2]:text-[1.55em] [&_:is(h3,h4,h5,h6)]:text-[1.3em] [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-6 [&_a]:rounded [&_a]:font-medium [&_a]:text-primary [&_a:hover]:bg-active [&_a:focus-visible]:bg-active [&_a_svg]:inline-block [&_a_svg]:size-[0.94em] [&_a_svg]:align-middle [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.9em] [&_code]:text-accent-foreground [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_blockquote]:border-l-3 [&_blockquote]:border-ring/60 [&_blockquote]:pl-4 [&_:is(th,td)]:border [&_:is(th,td)]:px-2.5 [&_:is(th,td)]:py-1.5">
      <Markdown
        remarkPlugins={doc && results ? [remarkGfm, interpolate(doc, results)] : [remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt || 'Image distante masquée'}</span>,
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
                <ArrowUpRight aria-hidden="true" />
                <span className="sr-only"> (nouvel onglet)</span>
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {source || 'Note vide'}
      </Markdown>
    </div>
  )
}

function Tree({
  value,
  label = 'Résultat',
  depth = 0,
}: {
  value: unknown
  label?: string
  depth?: number
}) {
  const [open, setOpen] = useState(depth === 0)
  if (!value || typeof value !== 'object' || depth > 7)
    return (
      <div>
        <b>{label}</b> {JSON.stringify(value)}
      </div>
    )
  const entries = open ? Object.entries(value) : []
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {label} <span className="ml-2">{describeValue(value)}</span>
      </summary>
      {entries.slice(0, 100).map(([k, v]) => (
        <Tree key={k} label={k} value={v} depth={depth + 1} />
      ))}
      {entries.length > 100 && <p>100 premières entrées. Consultez le JSON pour la suite.</p>}
    </details>
  )
}
type Rows = Record<string, unknown>[]
function Coordinates({ rows, lat, lon }: { rows: Rows; lat: string; lon: string }) {
  return (
    <div className="mx-4 mt-2 mb-4 text-xs text-muted-foreground [&_svg]:mb-2 [&_svg]:max-h-96 [&_svg]:w-full [&_svg]:bg-paper [&_line]:stroke-border [&_circle]:fill-primary/80 [&_circle]:stroke-background">
      <svg viewBox="0 0 720 360" role="img" aria-label="Coordonnées en latitude et longitude">
        {Array.from({ length: 13 }, (_, i) => (
          <line key={i} x1={60 * i} x2={60 * i} y1="0" y2="360" />
        ))}
        {Array.from({ length: 7 }, (_, i) => (
          <line key={i} y1={60 * i} y2={60 * i} x1="0" x2="720" />
        ))}
        {rows.map((r, i) => (
          <circle key={i} cx={(180 + Number(r[lon])) * 2} cy={(90 - Number(r[lat])) * 2} r={4}>
            <title>{String(r[lat]) + ', ' + String(r[lon])}</title>
          </circle>
        ))}
      </svg>
      <p>Longitude de −180° à 180° et latitude de 90° à −90°</p>
    </div>
  )
}

export function OutputView({
  output,
  cell,
  onSql,
  onChart,
  onEdit,
}: {
  output: Output
  cell: Cell
  onSql?: () => void
  onChart?: () => void
  onEdit?: (source: string) => void
}) {
  const [selected, select] = useState('')
  if (output.error)
    return (
      <pre
        className="max-h-88 overflow-auto bg-destructive/5 px-4 py-3.5 font-mono text-ui leading-relaxed wrap-anywhere whitespace-pre-wrap text-destructive"
        role="alert"
      >
        {output.error}
      </pre>
    )
  const { value } = output
  const rows = asTable(value)
  const isChart = cell.type === 'chart'
  if (isChart && output.stale)
    return (
      <p className={ui.muted + ' ' + 'p-5'}>
        Relancez le graphique pour afficher les nouvelles données.
      </p>
    )
  if (isChart && rows?.length) return <Plot rows={rows} config={chartConfig(cell)} />
  const simple = typeof value === 'number',
    text = typeof value === 'string'
  const small = rows && rows.length <= 1000 && !output.stale && !cell.parquet ? rows : null
  const graph = suggestChart(small)
  const fields = Object.keys(small?.[0] ?? {})
  const lat = fields.find((k) => /^(lat|latitude)$/i.test(k)),
    lon = fields.find((k) => /^(lon|lng|longitude)$/i.test(k))
  const options = rows
    ? ['Tableau']
    : simple
      ? ['Valeur', 'Indicateur']
      : text
        ? ['Texte', 'Markdown']
        : value !== null && typeof value === 'object'
          ? ['Arbre']
          : typeof value === 'boolean'
            ? ['Valeur']
            : []
  if (rows && graph.y) options.push('Courbe', 'Barres')
  if (
    small &&
    lat &&
    lon &&
    small.every(
      (r) =>
        Number.isFinite(r[lat]) &&
        Number.isFinite(r[lon]) &&
        Math.abs(Number(r[lat])) <= 90 &&
        Math.abs(Number(r[lon])) <= 180,
    )
  )
    options.push('Position')
  if (text && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value))
    options.unshift('Image')
  if (options.length) options.push('JSON')
  const view = options.includes(selected) ? selected : options[0]
  return (
    <div className="text-ui [&_pre]:max-h-88 [&_pre]:overflow-auto [&_pre]:px-4 [&_pre]:py-3.5 [&_pre]:font-mono [&_pre]:leading-relaxed [&_pre]:wrap-anywhere [&_pre]:whitespace-pre-wrap">
      {output.stdout && <pre>{output.stdout}</pre>}
      {view && (
        <div
          className="flex flex-wrap items-center gap-0.5 px-2.5 py-2 text-xs font-medium text-muted-foreground [&_button]:rounded-md [&_button]:px-2 [&_button]:py-1 [&_button:hover]:bg-paper [&_button:hover]:text-primary [&_[aria-pressed=true]]:bg-active [&_[aria-pressed=true]]:text-primary group-data-[application]/doc:hidden"
          role="group"
          aria-label={'Affichage de ' + cell.name}
        >
          {options.map((v) => (
            <button key={v} aria-pressed={view === v} onClick={() => select(v)}>
              {v}
            </button>
          ))}
        </div>
      )}
      {view === 'Tableau' && rows ? (
        <DataTable
          rows={rows}
          name={cell.parquet ? cell.name + '_apercu' : cell.name}
          onSql={onSql}
          onChart={onChart}
          onEdit={onEdit}
        />
      ) : view === 'Position' && small && lat && lon ? (
        <Coordinates rows={small} lat={lat} lon={lon} />
      ) : (view === 'Courbe' || view === 'Barres') && small ? (
        <Plot rows={small} config={{ ...graph, kind: view === 'Courbe' ? 'line' : 'bar' }} />
      ) : view === 'Arbre' ? (
        <div className="max-h-88 overflow-auto px-4 py-2 font-mono text-xs leading-loose wrap-anywhere [&_details>*:not(summary)]:pl-4 [&_:is(summary,b)]:font-medium [&_:is(summary,b)]:text-primary">
          <Tree value={value} />
        </div>
      ) : view === 'Indicateur' ? (
        <div className="px-5 py-3">
          <span className={ui.muted}>{cell.name}</span>
          <div className={ui.plotTotal}>{describeValue(value)}</div>
        </div>
      ) : view === 'Markdown' && text ? (
        <div className="p-4">
          <Note source={value} />
        </div>
      ) : view === 'Image' && text ? (
        <img src={value} alt={'Image de ' + cell.name} className="max-h-96 object-contain" />
      ) : view ? (
        <pre>
          {view === 'Texte'
            ? String(value)
            : view === 'Valeur' && typeof value === 'boolean'
              ? describeValue(value)
              : JSON.stringify(value, null, 2)}
        </pre>
      ) : (
        !output.stdout &&
        !output.functions?.length && (
          <p className={ui.muted + ' ' + 'p-3'}>Exécution terminée sans sortie.</p>
        )
      )}
    </div>
  )
}
