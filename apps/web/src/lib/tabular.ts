import Papa from 'papaparse'
import type { Cell } from 'read-excel-file/browser'

type Row = Record<string, unknown>
type Table = { name: string; rows: Row[] }
const MiB = 1024 * 1024
const maxRows = 20_000
const maxColumns = 200
const maxCells = 100_000
const maxResultCells = 500_000
const encoder = new TextEncoder()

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

function readCsv(bytes: Uint8Array): unknown[][] {
  const csv = decodeCsv(bytes)
  if (csv.includes('\0')) throw new Error('Ce fichier ne semble pas être un CSV texte.')
  // S'appuyer sur les titres, même si les lignes suivantes sont incomplètes.
  let delimiter = ';',
    quoted = false
  for (const char of csv.replace(/^[\r\n]+/, '')) {
    if (char === '"') quoted = !quoted
    if (quoted) continue
    if (char === '\r' || char === '\n') break
    if (char === ';' || char === ',' || char === '\t') {
      delimiter = char
      break
    }
  }
  const { data, errors } = Papa.parse<string[]>(csv, {
    delimiter,
    skipEmptyLines: true,
    preview: maxRows + 2,
  })
  if (errors.length) {
    throw new Error('CSV invalide. Vérifiez les guillemets et le séparateur.')
  }
  return data.map((row, i) =>
    i === 0 ? row : row.map((text) => (text === '' ? null : numberOrText(text))),
  )
}

function checkDimensions(rows: number, columns: number) {
  if (rows > maxRows + 1 || columns > maxColumns || (rows - 1) * columns > maxCells) {
    throw new Error('Table trop grande. Maximum 20 000 lignes, 200 colonnes et 100 000 valeurs.')
  }
}

function makeTable(name: string, values: unknown[][]): Table {
  if (!values.length) throw new Error('Le fichier est vide.')
  checkDimensions(values.length, values[0].length)
  const headers = values[0].map((value) =>
    String(value ?? '')
      .trim()
      .normalize('NFC'),
  )
  const names = new Set<string>()
  for (const header of headers) {
    if (!header) throw new Error('Chaque colonne doit avoir un titre dans « ' + name + ' ».')
    if (header.length > 256 || header.includes('\0')) throw new Error('Titre de colonne invalide.')
    const key = header.toLowerCase()
    if (names.has(key)) throw new Error('Colonne en double dans « ' + name + ' » : ' + header)
    names.add(key)
  }
  const rows: Row[] = []
  let bytes = 2
  for (let i = 1; i < values.length; i++) {
    const row = values[i]
    if (row.length !== headers.length) {
      throw new Error('Nombre de colonnes incohérent à la ligne ' + (i + 1) + ' de « ' + name + ' ».')
    }
    if (row.every((value) => value === null || value === '')) continue
    const record = Object.fromEntries(headers.map((field, j) => [field, row[j]]))
    bytes += encoder.encode(JSON.stringify(record)).length + (rows.length ? 1 : 0)
    if (bytes > 2 * MiB) throw new Error('Le tableau converti dépasse 2 Mio. Réduisez le fichier.')
    rows.push(record)
  }
  if (!rows.length) throw new Error('Aucune ligne de données dans « ' + name + ' ».')
  return { name, rows }
}

function excelValue({ value, format }: Cell<number | string>): unknown {
  if (value instanceof Date) return value.toISOString().replace(/T00:00:00\.000Z$/, '')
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

// Le lecteur complète les lacunes par des cellules vides. Contrôler aussi les
// coordonnées avant qu'une valeur isolée loin du tableau ne le fasse grossir.
function checkSheet(data: Uint8Array): number {
  const xml = new TextDecoder().decode(data)
  let row = 0,
    column = 0,
    width = 0
  for (const tag of xml.matchAll(/<(?:[\w-]+:)?(row|c)\b([^>]*)>/g)) {
    const address = /\sr\s*=\s*["']([^"']*)["']/.exec(tag[2])?.[1]
    if (tag[1] === 'row') {
      row = address ? Number(address) : row + 1
      column = 0
    } else {
      if (address) {
        const parts = /^([A-Z]{1,3})(\d+)$/.exec(address)
        if (!parts) throw new Error('Coordonnées de cellule XLSX invalides.')
        row = Math.max(row, Number(parts[2]))
        column = 0
        for (const letter of parts[1]) column = column * 26 + letter.charCodeAt(0) - 64
      } else {
        column++
      }
      width = Math.max(width, column)
    }
    checkDimensions(row, width)
  }
  return row * width
}

export async function readTables(
  file: File,
  reportSkipped?: (message: string) => void,
): Promise<Table[]> {
  if (!/\.(csv|xlsx)$/i.test(file.name)) throw new Error('Choisissez un fichier CSV ou XLSX.')
  if (file.size > 5 * MiB) throw new Error('Le fichier dépasse 5 Mio.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (/\.csv$/i.test(file.name)) return [makeTable(file.name, readCsv(bytes))]

  const [{ default: readExcel }, { unzipSync }] = await Promise.all([
    import('read-excel-file/browser'),
    import('fflate'),
  ])
  // Vérifier le volume déclaré avant la décompression des feuilles.
  let expanded = 0
  let entries = 0
  let worksheets: Record<string, Uint8Array>
  const tooLarge = new Error('Classeur XLSX trop volumineux.')
  try {
    worksheets = unzipSync(bytes, {
      filter(entry) {
        expanded += entry.originalSize
        if (expanded > 24 * MiB || ++entries > 500) throw tooLarge
        return /^xl\/worksheets\/[^/]+\.xml$/i.test(entry.name)
      },
    })
  } catch (error) {
    if (error === tooLarge) throw error
    throw new Error('Impossible de lire ce fichier XLSX.')
  }
  let total = 0
  for (const sheet of Object.values(worksheets)) {
    total += checkSheet(sheet)
    if (total > maxResultCells) throw tooLarge
  }
  const sheets = await readExcel(bytes, {
    detailed: true,
    trim: false,
    parseNumber: numberOrText,
    // La politique du navigateur interdit les workers construits à partir de blobs.
    worker: false,
  }).catch(() => {
    throw new Error('Classeur XLSX illisible. Vérifiez son format et sa protection.')
  })
  const tables: Table[] = []
  const issues: string[] = []
  for (const { sheet, cells } of sheets) {
    if (cells.length === 0) continue
    checkDimensions(cells.length, cells[0].length)
    try {
      tables.push(
        makeTable(
          sheet,
          cells.map((row) => row.map(excelValue)),
        ),
      )
    } catch (error) {
      // Une page de garde ou de notes ne doit pas bloquer les autres feuilles.
      // Les limites globales du classeur ont déjà été appliquées.
      if (!reportSkipped || !(error instanceof Error)) throw error
      issues.push('Feuille « ' + sheet + ' » ignorée. ' + error.message)
    }
  }
  if (!tables.length) throw new Error(issues[0] ?? 'Le classeur ne contient aucune feuille de données.')
  issues.forEach((message) => reportSkipped?.(message))
  return tables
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
