import {
  cellLanguages,
  isPythonAlias,
  isPythonFunctionName,
  isRustName,
  isValidCellName,
  MAX_SOURCE,
  MiB,
} from '../../execution-contract/src'
import { planExecution } from './graph'
import { imageFieldBytes, readImages } from './images'
import { parseParameter } from './parameter'
import { parseQuality } from './quality'
import { coverColors, isLakeId, type Cell, type CellType, type Notebook } from './types'

const MAX_FILE = 8 * MiB
const MAX_CELLS = 500
const utf8 = new TextEncoder()
const cellTypes: ReadonlySet<string> = new Set<CellType>([
  ...cellLanguages,
  'markdown',
  'data',
  'chart',
  'parameter',
  'quality',
])

function assertSize(value: string, limit: number, message: string): void {
  if (value.length > limit || utf8.encode(value).byteLength > limit) throw new Error(message)
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Un objet JSON était attendu.')
  }
  return value as Record<string, unknown>
}

export function readCover(value: unknown) {
  const color = coverColors.find((candidate) => candidate === value)
  if (!color) throw new Error('Couleur de couverture invalide.')
  return color
}

function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(value) ||
    value === 'prototype' ||
    Object.hasOwn(Object.prototype, value)
  ) {
    throw new Error('Identifiant de carnet ou de cellule invalide.')
  }
  return value
}

export { isValidCellName }

function validBinding(alias: string, name: string) {
  if (!alias.includes('.')) return isPythonFunctionName(name) && isPythonAlias(alias)
  const namespace = alias.slice(0, alias.indexOf('.'))
  return isValidCellName(namespace) && isRustName(name) && alias === namespace + '.' + name
}

function readBindings(value: unknown, type: string, inputs: string[]) {
  if (value === undefined) return []
  if (
    !Array.isArray(value) ||
    value.length > 64 ||
    (value.length && type !== 'javascript' && type !== 'typescript')
  )
    throw new Error('Liste de fonctions liées invalide.')
  const aliases = new Set<string>()
  return value.map((raw) => {
    const { cellId, name, alias } = record(raw)
    if (
      typeof cellId !== 'string' ||
      !inputs.includes(cellId) ||
      typeof name !== 'string' ||
      typeof alias !== 'string' ||
      !validBinding(alias, name) ||
      aliases.has(alias)
    )
      throw new Error('Fonction liée invalide ou nom déjà utilisé.')
    aliases.add(alias)
    return { cellId, name, alias }
  })
}

function readCell(input: unknown): Cell {
  const {
    id,
    type,
    name,
    source,
    dependsOn,
    bindings,
    engine,
    view,
    parquet,
    delimited,
    lakeId,
    images,
    disabled,
  } = record(input)
  if (disabled !== undefined && disabled !== true)
    throw new Error('État de désactivation de cellule invalide.')
  if (engine !== undefined && (type !== 'sql' || (engine !== 'sqlite' && engine !== 'duckdb')))
    throw new Error('Moteur SQL invalide.')
  if (view !== undefined && (view !== true || type !== 'sql' || engine !== 'duckdb'))
    throw new Error('Une vue nécessite une cellule SQL avec le moteur DuckDB.')
  if (parquet !== undefined && (type !== 'data' || parquet !== true || source !== ''))
    throw new Error('Une source Parquet doit rester vide dans le document.')
  if (
    delimited !== undefined &&
    ((delimited !== 'csv' && delimited !== 'tsv') ||
      type !== 'data' ||
      parquet !== undefined ||
      source !== '')
  )
    throw new Error('Une source CSV ou TSV liée doit rester vide dans le document.')
  if (lakeId !== undefined && (!isLakeId(lakeId) || (!parquet && !delimited)))
    throw new Error('Référence de table versionnée invalide. Vérifiez la source liée.')
  if (typeof type !== 'string' || !cellTypes.has(type)) {
    throw new Error('Type de cellule inconnu.')
  }
  if (!isValidCellName(name)) {
    throw new Error(
      'Nom de cellule invalide ou réservé. Utilisez une lettre minuscule puis des minuscules, chiffres ou traits de soulignement (64 caractères maximum).',
    )
  }
  if (typeof source !== 'string') throw new Error('Contenu de cellule invalide.')
  assertSize(source, MAX_SOURCE, 'Le contenu de la cellule dépasse 2 Mio.')
  if (type === 'parameter') parseParameter(source)
  if (type === 'quality') parseQuality(source)
  if (
    !Array.isArray(dependsOn) ||
    dependsOn.length > MAX_CELLS ||
    new Set(dependsOn).size !== dependsOn.length
  ) {
    throw new Error('Liste de dépendances invalide ou en double.')
  }
  const functions = readBindings(bindings, type, dependsOn)
  const attached = readImages(images, type, source)
  return {
    id: identifier(id),
    type: type as CellType,
    name,
    source,
    dependsOn: dependsOn.map(identifier),
    ...(disabled && { disabled }),
    ...(engine === 'duckdb' || engine === 'sqlite' ? { engine } : {}),
    ...(view && { view }),
    ...(parquet ? { parquet: true } : {}),
    ...(delimited && { delimited }),
    ...(lakeId && { lakeId }),
    ...(attached && { images: attached }),
    ...(functions.length ? { bindings: functions } : {}),
  }
}

/**
 * Copy only document fields. Execution results and service credentials belong
 * outside this aggregate. Authored source (including inline data) is preserved.
 */
function validate(input: unknown, decode: (raw: unknown) => Cell): Notebook {
  if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'schemaVersion'))
    throw new Error('Ce fichier JSON n’est pas un carnet Trame. Ouvrez un fichier .trame.json.')
  const { schemaVersion, id, title, cover, updatedAt, cells } = record(input)
  if (schemaVersion !== 1)
    throw new Error(
      'Version de carnet non prise en charge. Demandez un export Trame compatible avec la version 1.',
    )
  if (typeof title !== 'string' || title.length > 256)
    throw new Error('Titre invalide (256 caractères maximum).')
  if (
    typeof updatedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(updatedAt) ||
    !Number.isFinite(Date.parse(updatedAt)) ||
    new Date(updatedAt).toISOString().slice(0, 19) !== updatedAt.slice(0, 19)
  ) {
    throw new Error('Date de modification du carnet invalide.')
  }
  if (!Array.isArray(cells) || cells.length > MAX_CELLS) {
    throw new Error('Liste de cellules invalide (500 cellules maximum).')
  }
  const names = new Set<string>()
  const doc: Notebook = { schemaVersion, id: identifier(id), title, updatedAt, cells: [] }
  if (cover !== undefined) doc.cover = readCover(cover)
  let total = 0
  for (const raw of cells) {
    const cell = decode(raw)
    if (names.has(cell.name)) throw new Error('Ce nom de cellule est déjà utilisé.')
    total += cell.source.length
    if (total > MAX_FILE) throw new Error('Le carnet dépasse 8 Mio.')
    names.add(cell.name)
    doc.cells.push(cell)
  }
  planExecution(doc)
  return doc
}

// Seules les cellules intégralement validées et figées par le domaine peuvent
// être partagées entre deux révisions. Le cache ne retient pas les anciennes.
const bytes = new WeakMap<Cell, number>()

function immutableCell(input: unknown): Cell {
  if (bytes.has(input as Cell)) return input as Cell
  const cell = readCell(input)
  Object.freeze(cell.dependsOn)
  if (cell.bindings) {
    cell.bindings.forEach(Object.freeze)
    Object.freeze(cell.bindings)
  }
  Object.freeze(cell)
  const base = cell.images ? { ...cell, images: undefined } : cell
  bytes.set(
    cell,
    utf8.encode(JSON.stringify(base)).byteLength + (cell.images ? imageFieldBytes(cell.images) : 0),
  )
  return cell
}

/** Revalider le graphe sans sérialiser les tables inchangées à chaque frappe. */
export function readRevision(input: unknown): Notebook {
  const doc = validate(input, immutableCell)
  // Le cadre JSON inclut déjà les crochets. Ajouter les cellules et les virgules.
  let total = utf8.encode(JSON.stringify({ ...doc, cells: [] })).byteLength
  total += Math.max(0, doc.cells.length - 1)
  for (const cell of doc.cells) total += bytes.get(cell)!
  if (total > MAX_FILE) throw new Error('Le carnet dépasse 8 Mio.')
  return doc
}

export function readDocument(input: unknown): { notebook: Notebook; json: string } {
  const doc = validate(input, readCell)
  const json = JSON.stringify(doc)
  assertSize(json, MAX_FILE, 'Le carnet dépasse 8 Mio.')
  return { notebook: doc, json }
}

function decodeFile(json: string): unknown {
  if (typeof json !== 'string') throw new Error('Un fichier JSON est attendu.')
  assertSize(json, MAX_FILE, 'Le fichier dépasse 8 Mio.')
  try {
    return JSON.parse(json)
  } catch {
    throw new Error('Le fichier ne contient pas de JSON valide.')
  }
}

/** La vue initiale est une préférence de présentation du fichier, jamais une autorisation. */
export function openNotebook(json: string) {
  const input = decodeFile(json)
  return { notebook: readRevision(input), application: record(input).openIn === 'application' }
}

export function parseNotebook(json: string): Notebook {
  return readDocument(decodeFile(json)).notebook
}

export function serializeApplication(doc: Notebook, includeData = false): string {
  const { notebook } = readDocument(doc)
  if (!includeData) {
    for (const cell of notebook.cells) if (cell.type === 'data') cell.source = ''
  }
  const json = JSON.stringify({ ...notebook, openIn: 'application' })
  assertSize(json, MAX_FILE, 'L’application dépasse 8 Mio.')
  return json
}

export function serializeNotebook(doc: Notebook): string {
  return readDocument(doc).json
}

/**
 * Vide uniquement les cellules de données sur la copie validée.
 * Les notes, le code et les réglages de graphiques restent tels quels,
 * y compris les informations que l’auteur y a saisies directement.
 */
export function serializeTemplate(doc: Notebook): string {
  const { notebook } = readDocument(doc)
  for (const cell of notebook.cells) {
    if (cell.type === 'data') cell.source = ''
  }
  return JSON.stringify(notebook)
}
