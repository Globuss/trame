import { useState, useMemo } from 'react'
import {
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Pencil,
  Database,
  ListChecks,
  ChartNoAxesCombined,
} from 'lucide-react'
import * as ui from '@/components/ui/notebook'
import { Button } from '@/components/ui/button'
import { columnLabels } from '../labels'
import { IconButton, download } from '../Common'
import { EntryPopover } from './EntryPopover'
import { toCsv } from '@/lib/tabular'
import { columnsOf, type Column } from '@/lib/sql-query'
import {
  sortRows,
  tableNumber,
  tableSize,
  tableValue,
  updateEntry,
  type Entry,
  type Order,
} from './presentation'
import { cn } from '@/lib/utils'

export function DataTable({
  rows,
  name,
  columns,
  displayNames = false,
  preview,
  onSql,
  onChart,
  onQuality,
  highlight,
  accessibleName,
  pageSize: count = 12,
  onEdit,
}: {
  rows: Record<string, unknown>[]
  name: string
  columns?: Column[]
  displayNames?: boolean
  preview?: string
  onSql?: () => void
  onChart?: () => void
  onQuality?: () => void
  highlight?: string
  accessibleName?: string
  pageSize?: 12 | 20
  onEdit?: (source: string) => void
}) {
  const [edit, setEdit] = useState<Entry & { trigger: HTMLButtonElement; rows: typeof rows }>()
  const [offset, setOffset] = useState(0)
  const [order, sort] = useState<Order>()
  const fields = useMemo(() => columns ?? columnsOf(rows), [columns, rows])
  const labels = useMemo(() => (displayNames ? columnLabels(fields) : undefined), [displayNames, fields])
  const sorted = useMemo(() => sortRows(rows, order), [rows, order])
  const page = Math.min(offset, Math.max(0, Math.ceil(rows.length / count) - 1))
  const start = page * count
  const show = sorted.slice(start, start + count)
  if (edit && (edit.rows !== rows || !onEdit)) setEdit(undefined)
  if (order && !fields.some((field) => field.name === order.field)) {
    sort(undefined)
    setOffset(0)
  }
  if (!rows.length) return <p className={ui.muted + ' ' + 'p-4'}>Aucune ligne dans le résultat.</p>
  return (
    <div className="@container min-w-0 max-w-full tabular-nums">
      <div
        role="region"
        aria-label={accessibleName ?? 'Colonnes de ' + name}
        tabIndex={0}
        className={ui.tableScroll}
      >
        <table
          aria-label={accessibleName ?? 'Données de ' + name}
          className="w-full text-left text-ui [&_:is(th,td)]:max-w-80 [&_:is(th,td)]:truncate [&_:is(th,td)]:border-b [&_:is(th,td)]:px-6 @max-[720px]:[&_:is(th,td)]:px-4 @max-[545px]:[&_:is(th,td)]:px-2.5"
        >
          <thead className="bg-muted text-xs text-subtle [&_th]:py-1 [&_th]:font-semibold [&_th]:transition-colors [&_th:is(:hover,:focus-within)]:bg-accent [&_svg]:size-3.5 [&_svg]:text-primary [&_svg]:transition-opacity [&_th[aria-sort=none]_button:not(:hover,:focus-visible)_svg]:opacity-0">
            <tr>
              {fields.map(({ name: k, kind }, index) => (
                <th
                  key={k}
                  scope="col"
                  className={highlight === k ? 'bg-active text-primary' : undefined}
                  aria-sort={
                    order?.field === k ? (order.dir === 1 ? 'ascending' : 'descending') : 'none'
                  }
                >
                  <button
                    type="button"
                    title={preview ? 'Trier l’aperçu par « ' + k + ' »' : k}
                    className={cn(
                      'flex min-h-7 w-full items-center gap-1.5 rounded-sm -outline-offset-1',
                      kind === 'Nombre' && 'flex-row-reverse',
                    )}
                    onClick={() => {
                      sort({ field: k, dir: order?.field === k && order.dir === 1 ? -1 : 1 })
                      setOffset(0)
                    }}
                  >
                    <span className="truncate">{labels?.[index] ?? k}</span>
                    {order?.field === k ? (
                      order.dir === 1 ? (
                        <ArrowUp />
                      ) : (
                        <ArrowDown />
                      )
                    ) : (
                      <ArrowUpDown />
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="[&_tr]:transition-colors [&_tr:hover]:bg-editor [&_td]:h-9 [&_td]:py-1">
            {show.map((r, i) => (
              <tr key={i}>
                {fields.map(({ name: k, kind }) => {
                  const v = Object.hasOwn(r, k) ? r[k] : null
                  const value = tableValue(v)
                  const numeric = kind === 'Nombre'
                  return (
                    <td
                      key={k}
                      className={cn(
                        numeric && 'text-right',
                        highlight === k && 'bg-active/50 font-medium text-heading',
                        (v == null || (typeof v === 'string' && !v.trim())) &&
                          'text-xs text-muted-foreground italic',
                      )}
                      title={value.length > 32 ? value : undefined}
                    >
                      {onEdit && (typeof v === 'string' || typeof v === 'number') ? (
                        <button
                          type="button"
                          className={cn(
                            'flex min-h-6 min-w-10 max-w-full items-center gap-1.5 rounded py-0.5 hover:bg-active hover:ring-4 hover:ring-active focus-visible:bg-active aria-expanded:bg-active aria-expanded:ring-4 aria-expanded:ring-active [&_svg]:text-primary [&_svg]:opacity-0 [&_svg]:transition-opacity [&:is(:hover,:focus-visible,[aria-expanded=true])_svg]:opacity-100',
                            numeric && 'ml-auto flex-row-reverse',
                          )}
                          aria-label={'Modifier ' + k + ', valeur ' + (v === '' ? 'vide' : value)}
                          aria-haspopup="dialog"
                          aria-expanded={edit?.column === k && rows[edit.row] === r}
                          onClick={({ currentTarget: trigger }) => {
                            if (trigger !== edit?.trigger)
                              setEdit({
                                trigger,
                                rows,
                                row: order ? rows.indexOf(r) : start + i,
                                column: k,
                                initial: v,
                              })
                          }}
                        >
                          <span className="truncate">{value}</span>
                          <Pencil size={12} />
                        </button>
                      ) : (
                        value
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {onEdit && edit && (
        <EntryPopover
          key={edit.row + ':' + edit.column}
          edit={edit}
          close={() => setEdit((active) => (active === edit ? undefined : active))}
          apply={(value) => onEdit(updateEntry(rows, edit, value))}
        />
      )}
      <div className="flex flex-wrap items-center gap-x-2 px-2 py-1 text-xs text-subtle @max-[385px]:px-1.5">
        <div className="flex flex-wrap items-center">
          {onQuality && (
            <Button
              size="sm"
              variant="ghost"
              className={ui.visualizeBtn}
              aria-label="Ajouter un contrôle"
              onClick={onQuality}
            >
              <ListChecks />
              <span className="@max-[680px]:hidden">Ajouter un contrôle</span>
              <span className="@min-[680px]:hidden">Contrôle</span>
            </Button>
          )}
          {onSql && (
            <Button
              size="sm"
              variant="ghost"
              className={ui.visualizeBtn}
              aria-label="Interroger en SQL"
              onClick={onSql}
            >
              <Database />
              <span>
                <span className="@max-[680px]:hidden">Interroger en </span>SQL
              </span>
            </Button>
          )}
          {onChart && rows.length <= 1000 && (
            <Button
              size="sm"
              variant="ghost"
              className={ui.visualizeBtn}
              aria-label="Créer un graphique"
              onClick={onChart}
            >
              <ChartNoAxesCombined />
              <span className="@max-[680px]:hidden">Créer un graphique</span>
              <span className="@min-[680px]:hidden">Graphique</span>
            </Button>
          )}
        </div>
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end">
          {rows.length > count ? (
            <>
              <span className="mr-2 whitespace-nowrap" aria-live="polite">
                {tableNumber(start + 1)} à {tableNumber(start + show.length)} sur{' '}
                {tableNumber(rows.length)}
                {preview && ' dans l’aperçu'}
              </span>
              <IconButton
                label="Page précédente"
                disabled={page === 0}
                onClick={() => setOffset(page - 1)}
              >
                <ChevronLeft />
              </IconButton>
              <IconButton
                label="Page suivante"
                disabled={start + count >= rows.length}
                onClick={() => setOffset(page + 1)}
              >
                <ChevronRight />
              </IconButton>
            </>
          ) : (
            !columns && <span className="mr-2">{tableSize(rows.length, fields.length)}</span>
          )}
          <IconButton
            label={
              preview
                ? 'Télécharger le tableau CSV (aperçu ' + preview + ')'
                : 'Télécharger le tableau CSV'
            }
            onClick={() => download(toCsv(rows), name + '.csv', 'text/csv;charset=utf-8')}
          >
            <Download />
          </IconButton>
        </div>
      </div>
    </div>
  )
}
