import * as ui from '@/components/ui/notebook'
import { Summary } from '@/components/ui/disclosure'
import { useMemo, useState } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { ArrowUpRight } from 'lucide-react'
import { linkedLabel, type Cell, type Notebook } from '@trame/domain'
import { asTable } from '@/lib/tabular'
import { columnsOf } from '@/lib/sql-query'
import { chartConfig, type Output } from '@/lib/session'
import { interpolate, type Outputs, describeValue } from '@/lib/dynamic'
import { suggestChart } from '@/lib/templates'
import { DataTable } from './table/DataTable'
import { Plot } from './Plot'
import { tableNumber, tableSize } from './table/presentation'

export function Note({
  source,
  doc,
  results,
  images,
}: {
  source: string
  doc?: Notebook
  results?: Outputs
  images?: Cell['images']
}) {
  return (
    <div className="overflow-auto print:overflow-visible [&>*+*]:mt-[0.65em] [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:leading-tight [&_:is(h1,h2,h3,h4,h5,h6)]:tracking-tight [&_:is(h1,h2,h3,h4,h5,h6)]:text-foreground [&_h1]:text-[1.9em] [&_h2]:text-[1.55em] [&_:is(h3,h4,h5,h6)]:text-[1.3em] [&_ul]:list-disc [&_ol]:list-decimal [&_:is(ul,ol)]:pl-6 [&_a]:rounded [&_a]:font-medium [&_a]:text-primary [&_a:hover]:bg-active [&_a:focus-visible]:bg-active [&_a_svg]:inline-block [&_a_svg]:size-[0.94em] [&_a_svg]:align-middle [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[0.9em] [&_code]:text-accent-foreground [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_blockquote]:border-l-3 [&_blockquote]:border-ring/60 [&_blockquote]:pl-4 [&_:is(th,td)]:border [&_:is(th,td)]:px-2.5 [&_:is(th,td)]:py-1.5">
      <Markdown
        urlTransform={(url, key) => {
          if (key !== 'src') return defaultUrlTransform(url)
          if (!images || !url.startsWith('attachment:')) return ''
          const name = url.slice('attachment:'.length)
          const value = Object.hasOwn(images, name) ? images[name] : ''
          return /^data:image\/(?:png|jpeg|webp);base64,/.test(value) ? value : ''
        }}
        remarkPlugins={doc && results ? [remarkGfm, interpolate(doc, results)] : [remarkGfm]}
        components={{
          img: ({ src, alt }) =>
            src ? (
              <img
                src={src}
                alt={alt ?? ''}
                decoding="async"
                className="my-2 block h-auto max-h-[75vh] max-w-full break-inside-avoid rounded-lg object-contain print:max-h-[20cm]"
              />
            ) : (
              <span>{alt || 'Image distante masquée'}</span>
            ),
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
      <Summary leading className="min-h-6 gap-1">
        {label} <span className="ml-2">{describeValue(value)}</span>
      </Summary>
      {entries.slice(0, 100).map(([k, v]) => (
        <Tree key={k} label={k} value={v} depth={depth + 1} />
      ))}
      {entries.length > 100 && <p>Seules les 100 premières entrées sont affichées.</p>}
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
  reading = false,
  application = false,
  renderHeader,
  onSql,
  onChart,
  onQuality,
  onEdit,
}: {
  output: Output
  reading?: boolean
  application?: boolean
  renderHeader?: (modes?: React.ReactNode, dimensions?: string) => React.ReactNode
  cell: Cell
  onSql?: () => void
  onChart?: () => void
  onQuality?: () => void
  onEdit?: (source: string) => void
}) {
  const [selected, select] = useState('')
  const { value, error } = output
  const isChart = cell.type === 'chart'
  const rows = useMemo(() => (error ? null : asTable(value)), [value, error])
  const columns = useMemo(() => (rows && !isChart ? columnsOf(rows) : []), [rows, isChart])
  if (output.error) return null
  if (isChart && output.stale)
    return (
      <p className={ui.muted + ' ' + 'p-5'}>
        Relancez le graphique pour afficher les nouvelles données.
      </p>
    )
  if (isChart && rows?.length)
    return (
      <>
        {renderHeader?.()}
        <Plot rows={rows} config={chartConfig(cell)} externalTitle={!!renderHeader} />
      </>
    )
  const simple = typeof value === 'number',
    text = typeof value === 'string'
  const format =
    output.view || (cell.view && !output.stale)
      ? 'de la vue'
      : cell.lakeId
        ? 'de la table'
        : linkedLabel(cell)
  const small = !application && rows && rows.length <= 1000 && !output.stale && !format ? rows : null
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
  if (!application && options.length) options.push('JSON')
  const view = !application && options.includes(selected) ? selected : options[0]
  const modes = !application && view && (
    <div
      className="flex flex-wrap items-center gap-0.5 rounded-lg bg-paper p-0.5 text-caption font-medium text-subtle"
      role="group"
      aria-label={'Affichage de ' + cell.name}
    >
      {options.map((v) => (
        <button
          type="button"
          key={v}
          className="min-h-7 rounded-md px-2.5 text-subtle hover:text-heading focus-visible:z-1 aria-pressed:bg-background aria-pressed:text-heading aria-pressed:shadow-control @max-[545px]:px-2"
          aria-pressed={view === v}
          onClick={() => select(v)}
        >
          {v}
        </button>
      ))}
    </div>
  )
  const dimensions = rows?.length ? tableSize(rows.length, columns.length) : undefined
  return (
    <div className="text-ui [&_pre]:max-h-88 [&_pre]:overflow-auto [&_pre]:px-4 [&_pre]:py-3.5 [&_pre]:font-mono [&_pre]:leading-relaxed [&_pre]:wrap-anywhere [&_pre]:whitespace-pre-wrap">
      {output.stdout && (!application || value == null) && <pre>{output.stdout}</pre>}
      {renderHeader
        ? renderHeader(modes, dimensions)
        : modes && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-2 text-xs text-muted-foreground">
              {modes}
              {dimensions && (
                <span className="px-0.5 tabular-nums">
                  {format ? 'Aperçu ' + format + ' (' + dimensions + ')' : dimensions}
                </span>
              )}
            </div>
          )}
      {view === 'Tableau' && rows ? (
        <DataTable
          rows={rows}
          columns={columns}
          displayNames={reading || !!renderHeader}
          preview={application && format ? 'du tableau' : format}
          name={format ? cell.name + '_apercu' : cell.name}
          onSql={onSql}
          onQuality={onQuality}
          onChart={format ? undefined : onChart}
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
      ) : view === 'Indicateur' && simple ? (
        <div className="px-5 py-3">
          <span className={ui.muted}>{cell.name}</span>
          <div className={ui.plotTotal + ' font-sans tabular-nums'}>{tableNumber(value)}</div>
        </div>
      ) : view === 'Markdown' && text ? (
        <div className="p-4">
          <Note source={value} />
        </div>
      ) : view === 'Image' && text ? (
        <img src={value} alt={'Image de ' + cell.name} className="max-h-96 object-contain" />
      ) : view === 'Valeur' && simple && reading ? (
        <div className="px-4 pb-4 text-2xl font-semibold tracking-tight text-heading tabular-nums">
          {tableNumber(value)}
        </div>
      ) : view ? (
        <pre>
          {view === 'Texte'
            ? String(value)
            : view === 'Valeur' && simple
              ? tableNumber(value)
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
