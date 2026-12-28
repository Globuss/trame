import { openNotebook } from '@trame/domain'
import { tableNumber } from '@/lib/numbers'
import { maxResultCells, maxUploadBytes, type Table } from '@/lib/tableBounds'
import { importJupyter } from '@/lib/jupyter'
import { readTables } from '@/lib/tabular'
import { parseJsonTables, readJsonText } from '@/lib/jsonTables'
import { isGeoJson, parseGeoJsonTables } from '@/lib/geoJson'
import { readWorkbook, excelPreview, excelTable, type ExcelSheet } from '@/lib/excel'
import type { ImportReader, Inspection, Selection, Preview, ImportedTable } from './contract'
import type { SqliteTable } from './sqlite'

const MiB = 1024 * 1024
type Source = { excel: ExcelSheet } | { table: Table } | { sqlite: SqliteTable }

function encode(table: Table): ImportedTable {
  return { name: table.name, source: JSON.stringify(table.rows), count: table.rows.length }
}

function jsonKind(text: string, fileName: string) {
  if (/\.trame\.json$/i.test(fileName)) return 'notebook'
  if (/\.geojson$/i.test(fileName)) return 'geojson'
  if (!text.trimStart().startsWith('{')) return
  let root
  try {
    root = JSON.parse(text)
  } catch {
    return // Le lecteur de données donnera le diagnostic JSON.
  }
  if (
    Object.hasOwn(root, 'schemaVersion') &&
    (Array.isArray(root.cells) || Object.keys(root).length === 1)
  )
    return 'notebook'
  if (isGeoJson(root)) return 'geojson'
}

function summary({ index, header }: Selection, sources: Source[]) {
  const item = sources[index]
  if (!item) throw new Error('Choisissez un tableau disponible.')
  if ('excel' in item) return excelPreview(item.excel, header, 5)
  if ('sqlite' in item) {
    const { read, rowCount, warnings } = item.sqlite
    return { ...read(5), rowCount, warnings }
  }
  return { ...item.table, rowCount: item.table.rows.length, warnings: [] }
}

// Le fichier reste dans son worker pendant la sélection. Seuls quelques
// exemples et les tableaux finalement retenus reviennent au carnet.
export class LocalReader implements ImportReader {
  private sources: Source[] = []
  private closeDatabase?: () => void

  async open(file: File, allowNotebook: boolean): Promise<Inspection> {
    this.closeDatabase?.()
    this.closeDatabase = undefined
    this.sources = []
    if (/\.(md|markdown)$/i.test(file.name)) {
      if (!allowNotebook) throw new Error('Une note Markdown ne peut pas remplacer un tableau.')
      if (file.size > 2 * MiB) throw new Error('Le document Markdown dépasse 2 Mio.')
      let source: string
      try {
        source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      } catch {
        throw new Error('Enregistrez le document Markdown en UTF-8.')
      }
      if (!source.trim() || source.includes('\0'))
        throw new Error('Document Markdown vide ou illisible.')
      return { kind: 'markdown', source }
    }
    if (/\.ipynb$/i.test(file.name)) {
      if (!allowNotebook) throw new Error('Un carnet Jupyter ne peut pas remplacer un tableau.')
      if (file.size > 16 * MiB) throw new Error('Ce carnet Jupyter dépasse 16 Mio.')
      return { kind: 'notebook', application: false, ...importJupyter(await file.text(), file.name) }
    }
    if (/\.xls$/i.test(file.name))
      throw new Error(
        'Ce classeur est au format Excel 97-2003 (.xls). Enregistrez-le au format .xlsx ou CSV avant de l’importer.',
      )
    const skipped: string[] = []
    const sqlite = /\.(sqlite3?|db)$/i.test(file.name)
    if (sqlite) {
      const { readSqlite } = await import('./sqlite')
      const database = await readSqlite(file)
      this.closeDatabase = database.close
      this.sources = database.tables.map((sqlite) => ({ sqlite }))
      skipped.push(...database.skipped)
    } else if (/\.xlsx$/i.test(file.name)) {
      const sheets = await readWorkbook(file, (message) => skipped.push(message))
      this.sources = sheets.map((excel) => ({ excel }))
    } else {
      let tables: Table[]
      if (/\.(geojson|json)$/i.test(file.name)) {
        if (file.size > 8 * MiB) throw new Error('Le fichier JSON dépasse 8 Mio.')
        const text = await readJsonText(file)
        const kind = jsonKind(text, file.name)
        if (kind === 'notebook') {
          if (!allowNotebook) throw new Error('Un carnet Trame ne peut pas remplacer un tableau.')
          const { notebook: doc, application } = openNotebook(text)
          return { kind: 'notebook', doc, application, warnings: [] }
        }
        if (file.size > maxUploadBytes) throw new Error('Le fichier de données JSON dépasse 5 Mio.')
        tables =
          kind === 'geojson' ? parseGeoJsonTables(text, file.name) : parseJsonTables(text, file.name)
      } else {
        tables = await readTables(file)
      }
      if (tables.length === 1) return { kind: 'tables', tables: tables.map(encode) }
      this.sources = tables.map((table) => ({ table }))
    }
    if (!this.sources.length) throw new Error('Le fichier ne contient aucun tableau lisible.')
    const sheets = this.sources.map((source) =>
      'excel' in source
        ? {
            name: source.excel.name,
            header: { initial: source.excel.headerRow, last: source.excel.values.length - 1 },
          }
        : { name: 'table' in source ? source.table.name : source.sqlite.name },
    )
    return { kind: 'collection', sheets, skipped, ...(sqlite && { format: 'sqlite' }) }
  }

  async preview(selection: Selection): Promise<Preview> {
    const { rows, rowCount, warnings } = summary(selection, this.sources)
    const columns = Object.keys(rows[0] ?? {})
    return {
      columns,
      count: rowCount,
      warnings,
      rows: rows.slice(0, 5).map((row) =>
        columns.map((name) => {
          const value = row[name]
          const text =
            typeof value === 'number'
              ? tableNumber(value)
              : typeof value === 'boolean'
                ? value
                  ? 'Oui'
                  : 'Non'
                : String(value ?? '')
          return text.length > 128 ? text.slice(0, 127) + '…' : text
        }),
      ),
    }
  }

  async collect(selection: Selection[]) {
    if (!selection.length || new Set(selection.map((s) => s.index)).size !== selection.length)
      throw new Error('Choisissez au moins un tableau sans doublon.')
    let bytes = 0
    let remaining = maxResultCells
    return selection.map(({ index, header }) => {
      const item = this.sources[index]
      if (!item) throw new Error('Tableau introuvable.')
      let result: ImportedTable
      if ('sqlite' in item) {
        remaining -= item.sqlite.rowCount * item.sqlite.columns
        if (remaining < 0) throw new Error('Les tables SQLite dépassent ensemble 500 000 valeurs.')
        result = encode(item.sqlite.read())
      } else if ('excel' in item) {
        try {
          result = encode(excelTable(item.excel, header))
        } catch (e) {
          if (e instanceof Error) throw new Error('Feuille « ' + item.excel.name + ' ». ' + e.message)
          throw e
        }
      } else result = encode(item.table)
      bytes += new TextEncoder().encode(result.source).byteLength
      if (bytes > 8 * MiB)
        throw new Error('La sélection dépasse les 8 Mio du carnet. Retirez des tableaux.')
      return result
    })
  }
}
