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
    <div className="prose">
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
        {label} · {describeValue(value)}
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
    <div className="coordinates">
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
      <p>Longitude de −180° à 180° · Latitude de 90° à −90°</p>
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
      <pre className="error-output" role="alert">
        {output.error}
      </pre>
    )
  const { value } = output
  const rows = asTable(value)
  const isChart = cell.type === 'chart'
  if (isChart && output.stale)
    return <p className="muted p-5">Relancez le graphique pour afficher les nouvelles données.</p>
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
    <div className="result">
      {output.stdout && <pre>{output.stdout}</pre>}
      {view && (
        <div className="view-list" role="group" aria-label={'Affichage de ' + cell.name}>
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
        <div className="tree">
          <Tree value={value} />
        </div>
      ) : view === 'Indicateur' ? (
        <div className="px-5 py-3">
          <span className="muted">{cell.name}</span>
          <div className="plot-total">{describeValue(value)}</div>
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
        !output.functions?.length && <p className="muted p-3">Exécution terminée sans sortie.</p>
      )}
    </div>
  )
}
