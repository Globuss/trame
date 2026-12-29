import { useMemo, useState, type RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import { AtSign, ChevronRight } from 'lucide-react'
import { Toolbar } from 'radix-ui'
import type { Cell, Notebook } from '@trame/domain'
import { displayCellValue, displayValue, type Outputs } from '@/lib/dynamic'
import { columnReference } from '@/lib/noteValue'
import { isSqlPreview } from '@/lib/sql-query'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import * as ui from '@/components/ui/notebook'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import {
  ConditionalDialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { columnLabels, readable } from './labels'
import { insertValue } from './noteFormatting'

type Props = { doc: Notebook; outputs: Outputs; editor: RefObject<EditorView | null> }

function rowsOf(outputs: Outputs, cell: Cell): unknown[] | undefined {
  const out = outputs[cell.id]
  return out && !out.error && !out.stale && Array.isArray(out.value) ? out.value : undefined
}

function choices(row: unknown, preview: boolean) {
  const options = [
    { value: 'auto', label: 'Résultat automatique' },
    { value: 'count', label: preview ? 'Nombre de lignes de l’aperçu' : 'Nombre de lignes' },
  ]
  if (row && typeof row === 'object' && !Array.isArray(row)) {
    const fields = Object.keys(row).filter((key) => key && key.length <= 256)
    const labels = columnLabels(fields.map((name) => ({ name })))
    fields.forEach((field, i) =>
      options.push({ value: 'column:' + field, label: 'Colonne ' + labels[i] }),
    )
  } else if (row !== undefined) options.push({ value: 'item', label: 'Valeur de la ligne' })
  return options
}

function TableValue({
  doc,
  outputs,
  cell,
  insert,
  close,
}: Omit<Props, 'editor'> & { cell: Cell; insert: (key: string) => void; close: () => void }) {
  const [line, setLine] = useState('1')
  const [choice, select] = useState('auto')
  const rows = rowsOf(outputs, cell)
  const multiple = !!rows && rows.length > 1
  const index = multiple ? Number(line) - 1 : 0
  const row = rows?.[index]
  // La saisie du numéro de ligne ne parcourt jamais l'ensemble du tableau.
  const partial = isSqlPreview(cell, outputs[cell.id])
  const options = useMemo(() => choices(row, partial), [row, partial])
  const current = options.find((option) => option.value === choice)
  const showLine = multiple && choice !== 'auto' && choice !== 'count'
  const value =
    rows &&
    current &&
    (choice === 'auto'
      ? cell.name
      : choice === 'count'
        ? cell.name + '.length'
        : choice === 'item'
          ? cell.name + '[' + index + ']'
          : columnReference(cell.name, choice.slice('column:'.length), multiple ? index : undefined))
  const preview = !rows
    ? 'Actualisez le résultat avant de l’insérer.'
    : value
      ? displayValue(doc, outputs, value)
      : row === undefined
        ? 'Choisissez une ligne du tableau.'
        : 'Choisissez une colonne disponible.'
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent className={ui.modal}>
        <DialogTitle>Insérer une valeur</DialogTitle>
        <DialogDescription>
          Après chaque calcul, la note reprendra le résultat de{' '}
          <span className="font-medium text-heading wrap-anywhere">{readable(cell.name)}</span>.
          {partial &&
            ' Seul l’aperçu est disponible ici. Pour obtenir le total, utilisez COUNT(*) dans une cellule DuckDB.'}
        </DialogDescription>
        <Select
          label="Valeur à insérer"
          value={current?.value ?? ''}
          options={options}
          onValueChange={select}
        />
        {showLine && (
          <label className={ui.formField}>
            Numéro de ligne (1 à {rows.length.toLocaleString('fr-FR')})
            <input
              type="number"
              min={1}
              max={rows.length}
              step={1}
              value={line}
              onChange={(e) => setLine(e.target.value)}
            />
            <span className="mt-1.5 block text-xs font-normal text-muted-foreground">
              Dans l’ordre du résultat, avant le tri du tableau.
            </span>
          </label>
        )}
        <div className="rounded-md bg-paper px-3 py-2.5">
          <span className="text-xs text-muted-foreground">Aperçu</span>
          <output className="block font-medium text-heading tabular-nums wrap-anywhere">
            {preview}
          </output>
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Annuler</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button disabled={!value} onClick={() => value && insert(value)}>
              Insérer
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </ConditionalDialog>
  )
}

function Sources({ doc, outputs, choose }: Omit<Props, 'editor'> & { choose: (cell: Cell) => void }) {
  const sources = doc.cells.filter((cell) => cell.type !== 'markdown')
  if (!sources.length)
    return (
      <DropdownMenuItem disabled>Ajoutez d’abord une cellule de données ou de calcul.</DropdownMenuItem>
    )
  return sources.map((cell) => (
    <DropdownMenuItem key={cell.id} textValue={cell.name} onSelect={() => choose(cell)}>
      <span className="grid min-w-0 flex-1 text-left">
        <span className="truncate" title={cell.name}>
          {readable(cell.name)}
        </span>
        <span className="truncate text-xs text-muted-foreground">{displayCellValue(cell, outputs)}</span>
      </span>
      {rowsOf(outputs, cell) && <ChevronRight />}
    </DropdownMenuItem>
  ))
}

export function NoteValues({ doc, outputs, editor }: Props) {
  const [table, select] = useState<Cell>()
  function insert(value: string) {
    const view = editor.current
    if (view) view.dispatch(insertValue(view.state, value))
  }
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Toolbar.Button asChild>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Insérer une valeur"
              title="Insérer une valeur"
              className="h-7 min-w-7 gap-1 text-primary has-[>svg]:px-1.5"
            >
              <AtSign aria-hidden="true" />
              <span className="hidden sm:inline">Valeur</span>
            </Button>
          </Toolbar.Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="max-h-72 w-60 max-w-[85vw] overflow-y-auto"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!table) editor.current?.focus()
          }}
        >
          <Sources
            doc={doc}
            outputs={outputs}
            choose={(cell) => (rowsOf(outputs, cell) ? select(cell) : insert(cell.name))}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {table && (
        <TableValue
          doc={doc}
          outputs={outputs}
          cell={table}
          insert={insert}
          close={() => {
            select(undefined)
            editor.current?.focus()
          }}
        />
      )}
    </>
  )
}
