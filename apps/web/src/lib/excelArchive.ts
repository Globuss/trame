import { unzipSync } from 'fflate'
import { Parser } from 'saxen'
import { checkDimensions, maxResultCells } from './tableBounds'

const invalid = 'Classeur XLSX illisible. Vérifiez son format et sa protection.'
const oversized = 'Classeur XLSX trop volumineux.'
const decoder = new TextDecoder('utf-8', { fatal: true })

function localName(tag: string) {
  return tag.slice(tag.lastIndexOf(':') + 1)
}

// Appliquer les mêmes conventions de noms et d'entités XML que le lecteur
// de cellules, y compris si un éditeur préfixe les coordonnées.
function attributesOf(fields: Record<string, string>, decode: (s: string) => string) {
  const attributes: Record<string, string> = Object.create(null)
  for (const key in fields) {
    if (key.startsWith('xmlns:')) continue
    const name = localName(key)
    if (Object.hasOwn(attributes, name)) throw new Error(invalid)
    attributes[name] = decode(fields[key])
  }
  return attributes
}

function xmlParser() {
  const parser = new Parser()
  parser.on('error', () => {
    throw new Error(invalid)
  })
  return parser
}

// Le lecteur XLSX matérialise les cases vides entre deux coordonnées.
// Contrôler les adresses avant cette allocation, y compris les feuilles sans dimension.
function scan(data: Uint8Array) {
  let row = 0,
    column = 0,
    height = 0,
    width = 0
  let formula = false,
    inValue = false,
    cached = false,
    error = false
  let missing = 0
  const parser = xmlParser()
  parser.on('openTag', (tag, attrs, decode) => {
    const name = localName(tag)
    if (name === 'row' || name === 'c') {
      const { r: address, t: type } = attributesOf(attrs(), decode)
      if (name === 'row') {
        row = address ? Number(address) : row + 1
        if (!Number.isSafeInteger(row) || row < 1) throw new Error(invalid)
        column = 0
      } else {
        if (address) {
          const parts = /^([A-Z]{1,3})([1-9]\d*)$/.exec(address)
          if (!parts) throw new Error('Coordonnées de cellule XLSX invalides.')
          row = Math.max(row, Number(parts[2]))
          column = 0
          for (const letter of parts[1]) column = column * 26 + letter.charCodeAt(0) - 64
        } else column++
        width = Math.max(width, column)
        formula = cached = false
        error = type === 'e'
      }
      height = Math.max(row, height)
      checkDimensions(height, width)
    } else if (name === 'f') formula = true
    else if (name === 'v') inValue = true
  })
  const value = (text: string) => {
    if (inValue && text.trim()) cached = true
  }
  parser.on('text', value)
  parser.on('cdata', value)
  parser.on('closeTag', (tag) => {
    const name = localName(tag)
    if (name === 'v') inValue = false
    if (name === 'c' && (error || (formula && !cached))) missing++
  })
  parser.parse(decoder.decode(data))
  return { size: height * width, missing }
}

function eachElement(
  data: Uint8Array,
  name: string,
  visit: (attributes: Record<string, string>) => void,
) {
  const parser = xmlParser()
  parser.on('openTag', (tag, attributes, decode) => {
    if (localName(tag) === name) visit(attributesOf(attributes(), decode))
  })
  parser.parse(decoder.decode(data))
}

export type SheetEntry = { name: string; missing: number; issue?: string }

export function inspectWorkbook(bytes: Uint8Array): SheetEntry[] {
  const tooLarge = new Error(oversized)
  let expanded = 0,
    entries = 0,
    total = 0
  const sheets: SheetEntry[] = []
  try {
    const files = unzipSync(bytes, {
      filter(entry) {
        expanded += entry.originalSize
        if (expanded > 24 * 1024 * 1024 || ++entries > 500) throw tooLarge
        return entry.name.startsWith('xl/') && /\.xml(?:\.rels)?$/i.test(entry.name)
      },
    })
    // L'ordre des fichiers dans le ZIP et le numéro des onglets peuvent différer.
    const paths = new Map<string, string>()
    eachElement(files['xl/_rels/workbook.xml.rels'], 'Relationship', ({ Id, Target, Type }) => {
      if (Type?.endsWith('/worksheet'))
        paths.set(Id, Target.startsWith('/') ? Target.slice(1) : 'xl/' + Target)
    })
    const seen = new Set<string>()
    eachElement(files['xl/workbook.xml'], 'sheet', ({ name, id }) => {
      if (!name || !id || sheets.length >= 500) throw new Error(invalid)
      const path = paths.get(id)
      const info: SheetEntry = { name, missing: 0 }
      sheets.push(info)
      if (!path || !files[path]) {
        info.issue = 'Cet onglet ne contient pas de feuille de calcul lisible.'
        return
      }
      if (seen.has(path)) throw new Error(invalid)
      seen.add(path)
      try {
        const { size, missing } = scan(files[path])
        info.missing = missing
        total += size
      } catch (error) {
        info.issue = error instanceof Error && !(error instanceof TypeError) ? error.message : invalid
      }
      if (total > maxResultCells) throw tooLarge
    })
  } catch (error) {
    if (error === tooLarge) throw error
    throw new Error(invalid)
  }
  if (!sheets.length) throw new Error(invalid)
  return sheets
}
