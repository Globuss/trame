import readExcel, { readSheet, type Cell } from 'read-excel-file/universal-single-thread'
import { inspectWorkbook, type SheetEntry } from './excelArchive'
import { checkDimensions, maxUploadBytes, type Table } from './tableBounds'
import { makeTable } from './tableRows'

type Value = string | number | boolean | null
export type ExcelSheet = { name: string; values: Value[][]; headerRow: number; warnings: string[] }

function excelNumber(raw: string): number | string {
  const text = raw.trim()
  if (!text) return ''
  // Les cellules de type numérique peuvent contenir une notation scientifique.
  // Les codes à zéros initiaux et les identifiants longs restent du texte.
  if (/^-?(?:0\d+|\d{16,})$/.test(text)) return text
  const n = Number(text)
  if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n))) return text
  return n
}

function excelValue({ value, format }: Cell<number | string>): Value {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new Error('Une date Excel est hors limites.')
    return value.toISOString().replace(/T00:00:00\.000Z$/, '')
  }
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    format &&
    /^0{2,64}$/.test(format)
  ) {
    return String(value).padStart(format.length, '0')
  }
  return value
}

const populated = (v: Value) => v != null && (typeof v !== 'string' || !!v.trim())

function detectHeader(values: Value[][]) {
  const first = values.findIndex((row) => row.some(populated))
  if (first < 0) return 1
  // Une cellule de titre, parfois fusionnée, peut précéder un vrai tableau.
  if (values[first].filter(populated).length === 1) {
    for (let i = first + 1; i < Math.min(first + 25, values.length - 1); i++) {
      const row = values[i].filter(populated)
      if (row.length > 1) return row.every((v) => typeof v === 'string') ? i + 1 : first + 1
    }
  }
  return first + 1
}

const options = { trim: false, parseNumber: excelNumber }
const unreadable =
  'Feuille XLSX illisible. Vérifiez le format des cellules et la protection du classeur.'

async function readCells(bytes: Uint8Array, entries: SheetEntry[]) {
  // La lecture globale décode une seule fois les styles et les chaînes partagées.
  if (!entries.some((entry) => entry.issue)) {
    try {
      return (await readExcel(bytes, { ...options, detailed: true })).map(({ cells }) => cells)
    } catch {
      // Un type de cellule invalide suffit à faire rejeter le classeur entier.
      if (entries.length === 1) throw new Error(unreadable)
    }
  }
  // Réessayer uniquement les feuilles dont les dimensions ont été vérifiées.
  const result: Cell<string | number>[][][] = []
  for (const [i, entry] of entries.entries()) {
    if (!entry.issue) {
      try {
        result[i] = await readSheet(bytes, i + 1, { ...options, detailed: true })
      } catch {
        entry.issue = unreadable
      }
    }
  }
  return result
}

export async function readWorkbook(
  file: File,
  reportSkipped?: (message: string) => void,
): Promise<ExcelSheet[]> {
  if (file.size > maxUploadBytes) throw new Error('Le fichier dépasse 5 Mio.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const entries = inspectWorkbook(bytes)
  const pages = await readCells(bytes, entries)
  const sheets: ExcelSheet[] = []
  const skipped: string[] = []
  for (const [index, entry] of entries.entries()) {
    const { name, missing, issue } = entry
    const cells = pages[index]
    try {
      if (issue) throw new Error(issue)
      if (!cells?.length) {
        if (missing)
          throw new Error('Aucun résultat enregistré. Recalculez et enregistrez le classeur dans Excel.')
        continue
      }
      checkDimensions(cells.length, cells[0].length)
      const values = cells.map((row) => row.map(excelValue))
      const headerRow = detectHeader(values)
      if (headerRow >= values.length)
        throw new Error(
          'Aucune ligne de données. Vérifiez les titres et enregistrez les résultats des formules.',
        )
      const warnings = missing
        ? [
            (missing === 1 ? 'Une cellule restera vide' : missing + ' cellules resteront vides') +
              ' (erreur ou formule sans résultat enregistré). Recalculez puis enregistrez le classeur dans Excel.',
          ]
        : []
      sheets.push({ name, values, headerRow, warnings })
    } catch (error) {
      if (!reportSkipped || !(error instanceof Error)) throw error
      skipped.push('Feuille « ' + name + ' » ignorée. ' + error.message)
    }
  }
  if (!sheets.length) throw new Error(skipped[0] ?? 'Le classeur ne contient aucune feuille de données.')
  skipped.forEach((message) => reportSkipped?.(message))
  return sheets
}

function columnsFor(sheet: ExcelSheet, headerRow: number) {
  const { values } = sheet
  if (!Number.isInteger(headerRow) || headerRow < 1 || headerRow >= values.length)
    throw new Error('Choisissez une ligne de titres suivie de données.')
  const header = values[headerRow - 1]
  if (!header.some(populated))
    throw new Error('Cette ligne est vide. Choisissez une ligne avec des titres.')
  const data = values.slice(headerRow).filter((row) => row.some(populated))
  if (!data.length) throw new Error('Aucune donnée après cette ligne de titres.')
  const columns = header.flatMap((v, i) => {
    if (!populated(v) && !data.some((row) => populated(row[i]))) return []
    const kinds = new Set<string>()
    for (const row of data) {
      if (populated(row[i])) kinds.add(typeof row[i])
      if (kinds.size > 1) break
    }
    return [
      {
        index: i,
        title: String(v ?? '')
          .normalize('NFC')
          .trim(),
        mixed: kinds.size > 1,
      },
    ]
  })
  return { data, columns }
}

function convertSheet(sheet: ExcelSheet, headerRow: number, limit: number, repair: boolean) {
  const { data, columns } = columnsFor(sheet, headerRow)
  const warnings = [...sheet.warnings]
  const used = new Set<string>()
  const existing = new Set(columns.map((c) => c.title.toLowerCase()))
  let renamed = 0
  const headers = columns.map(({ title, index }) => {
    if (!repair) return title
    const missing = !title
    const base = title || 'Colonne ' + (index + 1)
    let name = base
    for (
      let i = 2;
      used.has(name.toLowerCase()) || ((missing || name !== base) && existing.has(name.toLowerCase()));
      i++
    ) {
      name = base + '_' + i
    }
    if (name !== title) renamed++
    used.add(name.toLowerCase())
    return name
  })
  if (renamed)
    warnings.push(
      renamed === 1
        ? 'Un titre manquant ou en double a été renommé.'
        : renamed + ' titres manquants ou en double ont été renommés.',
    )
  if (columns.some((c) => c.mixed))
    warnings.push('Les colonnes qui mélangent plusieurs types de valeurs sont importées en texte.')
  const rows = data.slice(0, limit).map((row) =>
    columns.map(({ index, mixed }) => {
      const v = row[index]
      if (!populated(v)) return null
      return mixed ? String(v) : v
    }),
  )
  const table = makeTable(sheet.name, [headers, ...rows])
  return { ...table, rowCount: data.length, columnCount: columns.length, warnings }
}

export function excelPreview(sheet: ExcelSheet, headerRow = sheet.headerRow, maxRows = 5) {
  return convertSheet(sheet, headerRow, maxRows, true)
}

export function excelTable(sheet: ExcelSheet, headerRow = sheet.headerRow): Table {
  const { name, rows } = convertSheet(sheet, headerRow, Infinity, true)
  return { name, rows }
}

export async function readExcelTables(
  file: File,
  reportSkipped?: (message: string) => void,
): Promise<Table[]> {
  const sheets = await readWorkbook(file, reportSkipped)
  const results: Table[] = []
  const skipped: string[] = []
  for (const sheet of sheets) {
    try {
      // Sans aperçu ni validation de l'utilisateur, conserver les titres ou signaler une erreur.
      const { name, rows } = convertSheet(sheet, sheet.headerRow, Infinity, false)
      results.push({ name, rows })
    } catch (error) {
      if (!reportSkipped || !(error instanceof Error)) throw error
      skipped.push('Feuille « ' + sheet.name + ' » ignorée. ' + error.message)
    }
  }
  if (!results.length) throw new Error(skipped[0])
  skipped.forEach((message) => reportSkipped?.(message))
  return results
}
