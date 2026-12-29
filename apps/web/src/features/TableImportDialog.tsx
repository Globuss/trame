import { useTableImport } from './table/useTableImport'
import { Check, Database, FileSpreadsheet, TriangleAlert } from 'lucide-react'
import type { Collection, ImportedTable, ImportReader, Preview } from '@/imports/contract'
import { tableScroll } from '@/components/ui/notebook'
import { Button } from '@/components/ui/button'
import {
  ConditionalDialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog'
import { Summary } from '@/components/ui/disclosure'
import { tableSize } from './table/presentation'

type Props = {
  collection: Collection
  reader: ImportReader
  replace: boolean
  selectOne?: boolean
  commit: (tables: ImportedTable[]) => void
  close: () => void
}

export function SampleTable({ sample }: { sample: Preview }) {
  return (
    <>
      <div
        tabIndex={0}
        role="region"
        aria-label="Aperçu des premières lignes"
        className={
          tableScroll +
          ' min-w-0 rounded-md border motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150'
        }
      >
        <table className="w-full border-collapse text-left text-xs tabular-nums whitespace-nowrap text-subtle">
          <thead className="bg-paper text-heading">
            <tr>
              {sample.columns.map((name) => (
                <th
                  key={name}
                  scope="col"
                  title={name}
                  className="max-w-56 truncate border-b px-3 py-2 font-semibold"
                >
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {sample.rows.map((row, index) => (
              <tr key={index}>
                {row.map((text, i) => (
                  <td key={i} title={text} className="max-w-56 truncate px-3 py-2">
                    {text}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sample.warnings.map((message) => (
        <p key={message} className="flex items-start gap-2 text-xs leading-relaxed text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          {message}
        </p>
      ))}
    </>
  )
}

export function TableImportDialog({ collection, reader, replace, selectOne, commit, close }: Props) {
  const { sheets, skipped } = collection
  const sqlite = collection.format === 'sqlite'
  const Icon = sqlite ? Database : FileSpreadsheet
  const excel = !!sheets[0].header
  const multi = !replace && !selectOne && sheets.length > 1
  const {
    index,
    focus,
    checked,
    choose,
    sheet,
    header,
    change,
    sample,
    error,
    busy,
    invalid,
    toggle,
    submit,
  } = useTableImport(sheets, reader, commit)
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent className="flex max-h-[90dvh] flex-col overflow-auto p-4 sm:max-w-3xl sm:p-6">
        <div className="space-y-1">
          <DialogTitle>
            {sqlite
              ? 'Explorer la base SQLite'
              : excel
                ? 'Importer un classeur Excel'
                : 'Importer des tableaux JSON'}
          </DialogTitle>
          <DialogDescription>
            {sqlite && 'Seules les tables sélectionnées seront copiées dans le carnet. '}
            {multi
              ? 'Cliquez sur un nom pour voir son contenu. Cochez les tables à importer.'
              : replace
                ? 'Choisissez la table qui remplacera les données actuelles.'
                : sheets.length > 1
                  ? 'Choisissez la table à analyser.'
                  : 'Vérifiez les colonnes avant l’import.'}
          </DialogDescription>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain sm:min-h-[min(13rem,30dvh)]">
          <div className={sheets.length > 1 ? 'grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]' : ''}>
            {sheets.length > 1 && (
              <div className="min-w-0 space-y-1">
                {multi && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      choose(
                        checked.size === sheets.length ? new Set() : new Set(sheets.map((_, i) => i)),
                      )
                    }
                  >
                    {checked.size === sheets.length ? 'Tout décocher' : 'Tout cocher'}
                  </Button>
                )}
                <div className="max-h-32 space-y-0.5 overflow-y-auto overscroll-contain pr-1 sm:max-h-72">
                  {sheets.map((item, i) => (
                    <div
                      key={i}
                      data-active={index === i ? '' : undefined}
                      className="flex items-center gap-1 rounded-md px-1 text-ui text-subtle transition-colors hover:bg-paper data-active:bg-active data-active:text-accent-foreground [content-visibility:auto] [contain-intrinsic-size:auto_36px]"
                    >
                      {multi && (
                        <label className="grid size-8 shrink-0 cursor-pointer place-items-center">
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            aria-label={'Importer ' + item.name}
                            checked={checked.has(i)}
                            disabled={busy}
                            onChange={() => toggle(i)}
                          />
                        </label>
                      )}
                      <button
                        type="button"
                        className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1 py-2 text-left focus-visible:-outline-offset-2"
                        title={item.name}
                        aria-pressed={index === i}
                        disabled={busy}
                        onClick={() => {
                          focus(i)
                          if (!multi) choose(new Set([i]))
                        }}
                      >
                        <span className="truncate">{item.name}</span>
                        {!multi && index === i && (
                          <Check className="ml-auto size-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            <div className="min-w-0 space-y-3" aria-busy={!sample && !error}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2 text-ui font-semibold text-heading">
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-chart" />
                    <span className="truncate">{sheet.name}</span>
                  </h3>
                  <p role="status" className="mt-1 text-xs tabular-nums text-subtle">
                    {sample
                      ? tableSize(sample.count, sample.columns.length)
                      : error
                        ? 'Aperçu indisponible'
                        : 'Lecture…'}
                  </p>
                </div>
                {sheet.header && (
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-subtle">
                    Ligne des titres
                    <input
                      type="number"
                      inputMode="numeric"
                      name="headerRow"
                      autoComplete="off"
                      disabled={busy}
                      min={1}
                      max={sheet.header.last}
                      className="h-8 w-20 rounded-md border border-input bg-background px-2 text-ui tabular-nums text-foreground"
                      value={header ?? ''}
                      onChange={(event) => {
                        const value = event.currentTarget.valueAsNumber
                        change((current) =>
                          current.map((old, i) =>
                            i === index ? (Number.isNaN(value) ? undefined : value) : old,
                          ),
                        )
                      }}
                    />
                  </label>
                )}
              </div>
              {sample && <SampleTable sample={sample} />}
            </div>
          </div>
          {!!skipped.length && (
            <details className="mt-4 text-xs leading-relaxed text-subtle">
              <Summary>
                {sqlite ? 'Tables ignorées' : 'Feuilles ignorées'} ({skipped.length})
              </Summary>
              {skipped.map((message, i) => (
                <p key={i} className="mt-1 wrap-anywhere">
                  {message}
                </p>
              ))}
            </details>
          )}
        </div>
        {invalid >= 0 && invalid !== index && (
          <p role="alert" className="text-ui wrap-anywhere text-negative">
            Vérifiez la ligne des titres de « {sheets[invalid].name} ».
          </p>
        )}
        {error && (
          <p role="alert" className="text-ui wrap-anywhere text-negative">
            {error}
          </p>
        )}
        <DialogFooter className="shrink-0 items-stretch sm:items-center">
          {multi && (
            <span className="mr-auto text-ui tabular-nums text-subtle" role="status">
              {checked.size} sur {sheets.length} {excel ? 'feuilles' : 'tableaux'}
            </span>
          )}
          <DialogClose asChild>
            <Button variant="outline">Annuler</Button>
          </DialogClose>
          <Button
            onClick={submit}
            disabled={busy || invalid >= 0 || !checked.size || (!sample && checked.has(index))}
          >
            {busy
              ? 'Import en cours…'
              : replace
                ? 'Remplacer'
                : checked.size > 1
                  ? 'Importer ' + checked.size + ' tableaux'
                  : 'Importer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </ConditionalDialog>
  )
}
