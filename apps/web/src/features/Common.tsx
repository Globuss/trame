import { useState, type ReactNode } from 'react'
import {
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  SlidersHorizontal,
  ChartNoAxesCombined,
  Code2,
  Database,
  Heading,
  Table2,
  ChevronLeft,
  ChevronRight,
  Download,
  Plus,
  ChevronDown,
  Upload,
  Pencil,
  type LucideIcon,
} from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import type { CellType } from '@trame/domain'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { types } from '@/lib/templates'
import { toCsv } from '@/lib/tabular'
import { cn } from '@/lib/utils'
export const glyphs: Record<CellType, LucideIcon> = {
  data: Table2,
  markdown: Heading,
  parameter: SlidersHorizontal,
  sql: Database,
  chart: ChartNoAxesCombined,
  javascript: Code2,
  typescript: Code2,
  python: Code2,
}
export function Glyph({ type }: { type: CellType }) {
  const Icon = glyphs[type]
  return <Icon className={'type-' + type + ' size-4 shrink-0'} aria-hidden="true" />
}
export function IconButton({
  label,
  onClick,
  children,
  disabled = false,
  pressed,
  className,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  pressed?: boolean
  className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          className={cn('tool', className)}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={5}>{label}</TooltipContent>
    </Tooltip>
  )
}
export function download(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const link = document.createElement('a')
  link.download = name.replace(/[^\p{L}\p{N}_. -]/gu, '_')
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
export type InsertType = CellType | 'upload'
export function AddBlock({
  onPick,
  small = false,
}: {
  onPick: (type: InsertType) => void
  small?: boolean
}) {
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size={small ? 'sm' : 'icon-sm'}
          className={small ? 'add-btn tiny-add' : 'pick-kind'}
          variant={small ? 'ghost' : 'outline'}
          aria-label={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
          title={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
        >
          {small ? <Plus /> : <ChevronDown />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={small ? 'center' : 'end'} className="w-52">
        {(Object.keys(types) as CellType[]).map((t) => (
          <DropdownMenuItem key={t} onSelect={() => onPick(t)}>
            <Glyph type={t} />
            {t === 'markdown' ? 'Texte · Markdown' : types[t]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('upload')}>
          <Upload />
          Importer CSV ou Excel
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (small) return menu
  return (
    <div className="add-group">
      <Button
        size="sm"
        className="add-btn"
        variant="outline"
        aria-label="Ajouter une cellule"
        title="Écrire ou coller du contenu"
        onClick={() => onPick('markdown')}
      >
        <Plus />
        Ajouter une cellule
      </Button>
      {menu}
    </div>
  )
}
type Edit = { row: number; column: string; initial: string | number }
function EntryDialog({
  edit,
  close,
  apply,
}: {
  edit: Edit
  close: () => void
  apply: (v: number | string) => void
}) {
  const [text, setText] = useState(String(edit.initial))
  const numeric = typeof edit.initial === 'number'
  const parsed = numeric ? Number(text.replace(',', '.')) : text
  const invalid = numeric && (!text.trim() || !Number.isFinite(parsed))
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close()
      }}
    >
      <DialogContent className="modal">
        <DialogTitle>Modifier une valeur</DialogTitle>
        <DialogDescription>
          Ligne {edit.row + 1} du tableau d’origine. Les calculs liés seront à relancer.
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid) {
              apply(parsed)
              close()
            }
          }}
        >
          <label className="form-field">
            {edit.column}
            {numeric ? (
              <input
                autoFocus
                autoComplete="off"
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            ) : (
              <textarea
                autoFocus
                autoComplete="off"
                rows={3}
                className="mt-2 block w-full rounded-md border p-2"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </label>
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              Saisissez un nombre.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              Annuler
            </Button>
            <Button disabled={invalid || edit.initial === parsed}>Enregistrer</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
export function DataTable({
  rows,
  name,
  onSql,
  onChart,
  onEdit,
}: {
  rows: Record<string, unknown>[]
  name: string
  onSql?: () => void
  onChart?: () => void
  onEdit?: (source: string) => void
}) {
  const [edit, setEdit] = useState<Edit>()
  const [offset, setOffset] = useState(0)
  const count = 6
  const page = Math.min(offset, Math.max(0, Math.ceil(rows.length / count) - 1))
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  const start = page * count
  const values = rows.slice(start, start + count)
  const [order, sort] = useState<{ field: string; dir: number }>()
  if (!rows.length) return <p className="muted p-4">Aucune ligne dans le résultat.</p>
  const show = order
    ? [...rows]
        .sort((a, b) => {
          const x = a[order.field],
            y = b[order.field]
          return (
            (typeof x === 'number' && typeof y === 'number'
              ? x - y
              : String(x).localeCompare(String(y), 'fr')) * order.dir
          )
        })
        .slice(start, start + count)
    : values
  return (
    <div className="data-table">
      <div className="overflow-auto">
        <table aria-label={'Données de ' + name}>
          <thead>
            <tr>
              {keys.map((k) => (
                <th
                  key={k}
                  aria-sort={
                    order?.field === k ? (order.dir === 1 ? 'ascending' : 'descending') : 'none'
                  }
                >
                  <button
                    onClick={() => {
                      sort({ field: k, dir: order?.field === k ? -order.dir : 1 })
                      setOffset(0)
                    }}
                  >
                    <span className="truncate">{k}</span>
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
          <tbody>
            {show.map((r, i) => (
              <tr key={i}>
                {keys.map((k) => {
                  const v = Object.hasOwn(r, k) ? r[k] : null
                  const value = v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)
                  return (
                    <td key={k} title={value.length > 32 ? value : undefined}>
                      {onEdit && (typeof v === 'string' || typeof v === 'number') ? (
                        <button
                          className="edit-value"
                          aria-label={'Modifier ' + k + ' · ' + value}
                          onClick={() => setEdit({ row: rows.indexOf(r), column: k, initial: v })}
                        >
                          <span className="truncate">{value || '—'}</span>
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
        <EntryDialog
          edit={edit}
          close={() => setEdit(undefined)}
          apply={(v) =>
            onEdit(JSON.stringify(rows.map((r, i) => (i === edit.row ? { ...r, [edit.column]: v } : r))))
          }
        />
      )}
      <div className="table-bottom">
        <span>
          {start + 1}–{start + values.length} sur {rows.length} ligne{rows.length > 1 ? 's' : ''}
        </span>
        <div className="flex items-center">
          {onSql && (
            <Button
              size="sm"
              variant="ghost"
              className="visualize-btn"
              aria-label="Interroger en SQL"
              onClick={onSql}
            >
              <Database />
              <span>
                <span className="query-label">Interroger en </span>SQL
              </span>
            </Button>
          )}
          {onChart && rows.length <= 1000 && (
            <Button size="sm" variant="ghost" className="visualize-btn" onClick={onChart}>
              <ChartNoAxesCombined />
              Graphique
            </Button>
          )}
          {rows.length > count && (
            <>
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
          )}
          <IconButton
            label="Télécharger le tableau CSV"
            onClick={() => download(toCsv(rows), name + '.csv', 'text/csv;charset=utf-8')}
          >
            <Download />
          </IconButton>
        </div>
      </div>
    </div>
  )
}
