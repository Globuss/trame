import Papa from 'papaparse'
import { maxRows, maxColumns, maxResultCells, maxUploadBytes, type Row, type Table } from './tableBounds'
import { makeTable } from './tableRows'

export function asTable(value: unknown): Row[] | null {
  if (!Array.isArray(value)) return null
  const columns = new Set<string>()
  for (const row of value) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return null
    const prototype = Object.getPrototypeOf(row)
    if (prototype !== Object.prototype && prototype !== null) return null
    // Un résultat très hétérogène reste consultable en JSON, sans matérialiser
    // une matrice presque vide en mémoire pour l'affichage ou le téléchargement.
    for (const field of Object.keys(row)) {
      columns.add(field)
      if (columns.size > maxColumns || columns.size * value.length > maxResultCells) return null
    }
  }
  return value
}

// Conserver les codes à zéros initiaux et les nombres qu’un tableur arrondirait.
function numberOrText(text: string): number | string {
  if (!/^-?(?:0|[1-9]\d*)(?:[.,]\d+)?$/.test(text)) return text
  if (text.replace(/\D/g, '').length > 15) return text
  return Number(text.replace(',', '.'))
}

function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

function readCsv(bytes: Uint8Array, tabSeparated: boolean): unknown[][] {
  const csv = decodeCsv(bytes)
  if (csv.includes('\0')) throw new Error('Ce fichier ne semble pas être un CSV texte.')
  // S'appuyer sur les titres, même si les lignes suivantes sont incomplètes.
  const delimiter = tabSeparated ? '\t' : csvDelimiter(csv)
  const { data, errors } = Papa.parse<string[]>(csv, {
    delimiter,
    skipEmptyLines: true,
    preview: maxRows + 2,
  })
  if (errors.length) {
    throw new Error('Fichier CSV ou TSV invalide. Vérifiez les guillemets et le séparateur.')
  }
  return data.map((row, i) =>
    i === 0 ? row : row.map((text) => (text === '' ? null : numberOrText(text))),
  )
}

function csvDelimiter(csv: string) {
  let quoted = false
  for (const char of csv.replace(/^[\r\n]+/, '')) {
    if (char === '"') quoted = !quoted
    if (quoted) continue
    if (char === '\r' || char === '\n') break
    if (char === ';' || char === ',' || char === '\t') {
      return char
    }
  }
  return ';'
}

export async function readTables(
  file: File,
  reportSkipped?: (message: string) => void,
): Promise<Table[]> {
  if (/\.(json|jsonl|ndjson)$/i.test(file.name)) {
    const { readJsonTables } = await import('./jsonTables')
    return readJsonTables(file)
  }
  if (/\.xlsx$/i.test(file.name)) {
    const { readExcelTables } = await import('./excel')
    return readExcelTables(file, reportSkipped)
  }
  if (/\.xls$/i.test(file.name))
    throw new Error('Dans Excel, enregistrez le classeur au format XLSX puis réessayez.')
  if (!/\.(csv|tsv)$/i.test(file.name))
    throw new Error('Choisissez un fichier CSV, TSV, XLSX, JSON, JSONL ou NDJSON.')
  if (file.size > maxUploadBytes) throw new Error('Le fichier dépasse 5 Mio.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  return [makeTable(file.name, readCsv(bytes, /\.tsv$/i.test(file.name)))]
}

function csvValue(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'number') return String(value).replace('.', ',')
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  // Les guillemets CSV seuls ne neutralisent pas une formule dans un tableur.
  return /^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(text) ? "'" + text : text
}

export function toCsv(rows: Row[]): string {
  if (!rows.length) return ''
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  if (keys.length > maxColumns || keys.length * rows.length > maxResultCells) {
    throw new Error(
      'Résultat trop grand pour un export CSV. Réduisez le nombre de lignes ou de colonnes.',
    )
  }
  const lines = rows.map((row) => keys.map((key) => csvValue(Object.hasOwn(row, key) ? row[key] : null)))
  return '\uFEFF' + Papa.unparse([keys.map(csvValue), ...lines], { delimiter: ';', newline: '\r\n' })
}
