import {
  checkDimensions,
  maxColumns,
  maxResultCells,
  maxTableBytes,
  maxUploadBytes,
  type Row,
  type Table,
} from './tableBounds'

const encoder = new TextEncoder()
const reserved = new Set(['__proto__', 'prototype', 'constructor'])
const expected = 'Le JSON doit contenir un objet ou une liste d’objets.'

function isRow(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

// Le parseur fournit le texte exact du nombre avant arrondi en virgule flottante.
// Si le navigateur est ancien, signaler le risque au lieu de changer un identifiant.
function readValue(key: string, value: unknown, context?: { source?: string }) {
  if (reserved.has(key)) throw new Error('Une clé JSON est réservée. Renommez-la avant l’import.')
  if (typeof value !== 'number') return value
  if (!Number.isFinite(value)) throw new Error('Nombre JSON hors plage. Placez-le entre guillemets.')
  if (Number.isInteger(value) && !Number.isSafeInteger(value)) {
    if (context?.source) return context.source
    throw new Error('Placez les grands entiers entre guillemets pour préserver leur valeur.')
  }
  return value
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text, readValue)
  } catch (error) {
    if (error instanceof RangeError) throw new Error('Le JSON contient trop de niveaux imbriqués.')
    if (error instanceof SyntaxError)
      throw new Error('JSON invalide. Vérifiez les virgules, les guillemets et les accolades.')
    throw error
  }
}

function readLines(text: string) {
  const rows: Row[] = []
  for (const [index, line] of text.split(/\r\n?|\n/).entries()) {
    if (!line.trim()) continue
    try {
      const item = parse(line)
      if (!isRow(item)) throw new Error('Un objet JSON par ligne est attendu.')
      rows.push(item)
      checkDimensions(rows.length + 1, 1)
    } catch (error) {
      if (!(error instanceof Error)) throw error
      throw new Error('Ligne ' + (index + 1) + '. ' + error.message)
    }
  }
  return rows
}

function validKey(name: string) {
  return name.trim().length > 0 && name.length <= 256 && !name.includes('\0')
}

// Les moteurs SQL du serveur exigent un seul type par colonne. Les champs
// imbriqués deviennent du texte JSON, accessible avec json_extract.
function scalar(value: unknown, asText: boolean) {
  if (value == null) return null
  if (typeof value === 'object') return JSON.stringify(value)
  return asText ? String(value) : value
}

// L’union des clés permet de requêter les champs absents de la première ligne.
function table(name: string, input: unknown[], remaining = maxResultCells): Table {
  if (!input.length) throw new Error('Aucune ligne de données dans le JSON.')
  checkDimensions(input.length + 1, 1)
  if (!input.every(isRow)) throw new Error('Chaque ligne du tableau JSON doit être un objet.')
  const columns = new Map<string, { name: string; kind?: string }>()
  for (const row of input) {
    for (const [key, value] of Object.entries(row)) {
      if (!validKey(key)) throw new Error('Titre de colonne JSON invalide.')
      const normalized = key.normalize('NFC').toLowerCase()
      const field = columns.get(normalized) ?? { name: key }
      if (field.name !== key) throw new Error('Deux colonnes JSON ont le même nom. Renommez-en une.')
      if (value !== null) {
        const kind = typeof value === 'object' ? 'string' : typeof value
        field.kind = !field.kind || field.kind === kind ? kind : 'string'
      }
      columns.set(normalized, field)
      checkDimensions(input.length + 1, columns.size)
    }
  }
  if (!columns.size) throw new Error('Le JSON ne contient aucune colonne de données.')
  if (input.length * columns.size > remaining)
    throw new Error('Les tableaux JSON dépassent ensemble 500 000 valeurs.')
  const keys = [...columns.values()]
  let bytes = 2
  const rows = input.map((row, i) => {
    const record = Object.fromEntries(
      keys.map(({ name, kind }) => [
        name,
        Object.hasOwn(row, name) ? scalar(row[name], kind === 'string') : null,
      ]),
    )
    bytes += encoder.encode(JSON.stringify(record)).length + (i ? 1 : 0)
    if (bytes > maxTableBytes) throw new Error('Le tableau converti dépasse 2 Mio. Réduisez le fichier.')
    return record
  })
  return { name, rows }
}

function tooLarge() {
  return new Error('Le fichier de données JSON dépasse 5 Mio.')
}

export function parseJsonTables(text: string, fileName: string): Table[] {
  if (text.length > maxUploadBytes || encoder.encode(text).length > maxUploadBytes) throw tooLarge()
  text = text.replace(/^\uFEFF/, '')
  if (!text.trim()) throw new Error('Le fichier JSON est vide.')
  if (/\.(jsonl|ndjson)$/i.test(fileName)) return [table(fileName, readLines(text))]
  const root = parse(text)
  if (Array.isArray(root)) return [table(fileName, root)]
  if (!isRow(root)) throw new Error(expected)
  if (Array.isArray(root.cells) && ('schemaVersion' in root || 'nbformat' in root))
    throw new Error('Ouvrez ce carnet depuis « Importer un fichier » pour ne pas remplacer un tableau.')

  const tables: Table[] = []
  let remaining = maxResultCells
  for (const [name, rows] of Object.entries(root)) {
    if (!Array.isArray(rows) || !rows.length || !rows.some(isRow)) continue
    if (tables.length >= maxColumns) throw new Error('Le fichier contient plus de 200 tableaux JSON.')
    if (!validKey(name)) throw new Error('Nom de tableau JSON invalide.')
    const result = table(name, rows, remaining)
    remaining -= rows.length * Object.keys(result.rows[0]).length
    tables.push(result)
  }
  return tables.length ? tables : [table(fileName, [root])]
}

export async function readJsonText(file: File): Promise<string> {
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Error('Le JSON doit être enregistré en UTF-8.')
  }
}

export async function readJsonTables(file: File): Promise<Table[]> {
  if (file.size > maxUploadBytes) throw tooLarge()
  return parseJsonTables(await readJsonText(file), file.name)
}

export { parse as parseJsonValue, table as jsonTable }
