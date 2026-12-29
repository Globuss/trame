import { callProvenance, declaredTypes, type RevisionCall } from './calls'
import type { CallSummary, PublishedFunction } from '../../execution-contract/src/functions'
import { parseQuality } from './quality'
import type { SqlMutation } from './sqlTables'
import { isLakeId, isTablePreview, linkedFormat, linkedLabel, type Cell, type CellType } from './types'

export type RevisionInput = { cellId: string; revision: number }
export type RevisionFunction = PublishedFunction

type Runner = { id: string; version: string }
const columnTypes = ['BIGINT', 'DOUBLE', 'VARCHAR', 'BOOLEAN'] as const
type EmptySchema = readonly { name: string; type: (typeof columnTypes)[number] }[]
type Output = {
  value: unknown
  ms: number
  functions?: readonly RevisionFunction[]
  calls?: readonly CallSummary[]
}
type LakeSnapshot = { tableId: string; version: number; previousVersion?: number }
type Options = { interactive?: boolean; runner?: Runner; lake?: LakeSnapshot }
type Mutation = {
  operation: SqlMutation['operation']
  tableId: string
  tableName: string
  previousRevision: number
  revision: number
  writerId: string
  writerName: string
  writerRevision: number
  rows: number
}
type Details = {
  runner?: Runner
  lake?: LakeSnapshot
  mutation?: Mutation
  emptySchema?: EmptySchema
  cellId: string
  revision: number
  name: string
  type: CellType
  engine?: Cell['engine']
  view?: true
  parquet?: true
  delimited?: 'csv' | 'tsv'
  /** Tableau complet. La disponibilité des octets est indiquée séparément. */
  tabular?: true
  at: string
  ms: number
  inputs: RevisionInput[]
  calls?: RevisionCall[]
  functions: RevisionFunction[]
  functionsTruncated: boolean
  interactive: boolean
  bytes: number
  summary: string
}

export type Revision = Details & {
  readonly available: boolean
  readonly reason?: 'oversized' | 'evicted'
  readonly value?: unknown
}

const MiB = 1024 * 1024
const MAX_METADATA = 2 * MiB
const MAX_ENTRIES = 2_000
const MAX_CELLS = 8_192
const MAX_FUNCTIONS = 64
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// Conserver des octets plutôt que les objets du moteur permet de mesurer les instantanés
// et de les dissocier des entrées, de la session et des lectures ultérieures.
function encodeValue(value: unknown): Uint8Array {
  try {
    return encoder.encode(
      JSON.stringify(value, (_key, item) => {
        if (
          ['bigint', 'function', 'undefined', 'symbol'].includes(typeof item) ||
          (typeof item === 'number' && !Number.isFinite(item))
        )
          throw new Error()
        return item
      }),
    )
  } catch {
    throw new Error('Résultat incompatible avec le format JSON.')
  }
}

function describe(value: unknown) {
  if (Array.isArray(value)) return value.length + (value.length > 1 ? ' lignes' : ' ligne')
  if (value === null) return 'Valeur nulle'
  if (typeof value === 'string') return value.length + (value.length > 1 ? ' caractères' : ' caractère')
  if (typeof value === 'number') return 'Nombre'
  if (typeof value === 'boolean') return 'Booléen'
  const count = Object.keys(value as object).length
  return count + (count > 1 ? ' champs' : ' champ')
}

function isTable(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))
  )
}

export function writableTable(cell: Cell) {
  return !isTablePreview(cell) && (cell.type === 'data' || cell.type === 'sql')
}

function previewLabel(cell: Cell) {
  if (cell.lakeId) return 'Aperçu de la table DuckLake, '
  const file = linkedLabel(cell)
  return file ? 'Aperçu du fichier ' + file + ', ' : 'Aperçu de la vue, '
}

function emptyTableSchema(columns: EmptySchema): EmptySchema {
  return columns.map(({ name, type }) => {
    if (typeof name !== 'string' || !name || name.includes('\0') || !columnTypes.includes(type))
      throw new Error('Colonne invalide dans le schéma de la table vide.')
    return { name, type }
  })
}

function identity(id: string) {
  if (typeof id !== 'string' || id.length < 1 || id.length > 128) {
    throw new Error('Identifiant de cellule invalide.')
  }
  return id
}

function lakeSnapshot(cell: Cell, { tableId, version, previousVersion }: LakeSnapshot): LakeSnapshot {
  const linked = cell.type === 'data' && linkedFormat(cell) && cell.lakeId === tableId
  if (
    (!linked && cell.type !== 'sql' && cell.type !== 'quality') ||
    !isLakeId(tableId) ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    throw new Error('Référence de version DuckLake invalide.')
  if (previousVersion === undefined) return { tableId, version }
  if (
    cell.type !== 'quality' ||
    parseQuality(cell.source).kind !== 'variation' ||
    !Number.isSafeInteger(previousVersion) ||
    previousVersion < 1 ||
    previousVersion >= version
  )
    throw new Error('Référence de version précédente DuckLake invalide.')
  return { tableId, version, previousVersion }
}

function provenance(inputs: readonly RevisionInput[]) {
  if (inputs.length > 500) throw new Error('Trop d’entrées pour cette révision.')
  return inputs.map(({ cellId, revision }) => {
    if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('Révision d’entrée invalide.')
    return { cellId: identity(cellId), revision }
  })
}

function descriptors(list: readonly RevisionFunction[]) {
  let functionsTruncated = list.length > MAX_FUNCTIONS
  const functions = list.slice(0, MAX_FUNCTIONS).map((fn) => {
    const { name, signature, documentation } = fn
    if (name.length > 128 || signature.length > 512 || documentation.length > 1024)
      functionsTruncated = true
    return {
      name: name.slice(0, 128),
      signature: signature.slice(0, 512),
      documentation: documentation.slice(0, 1024),
      ...declaredTypes(fn),
    }
  })
  return { functions, functionsTruncated }
}

type Entry = {
  cellId: string
  revision: number
  timestamp: number
  details: Uint8Array
  value?: Uint8Array
}

// Les listes d’historique ne décodent aucun tableau avant lecture de sa valeur.
// Une vue déjà renvoyée perd elle aussi l’accès aux octets évincés.
function view(entry: Entry, limit: number): Revision {
  const details: Details = JSON.parse(decoder.decode(entry.details))
  const reason = details.bytes > limit ? 'oversized' : 'evicted'
  if (!entry.value) return { ...details, available: false, reason }
  return {
    ...details,
    get available() {
      return entry.value !== undefined
    },
    get reason() {
      return entry.value ? undefined : reason
    },
    get value(): unknown {
      return entry.value && JSON.parse(decoder.decode(entry.value))
    },
  }
}

/** Un registre par carnet en mémoire. Aucun lien vers le code ou la sortie standard. */
export class RevisionRegistry {
  readonly #limit: number
  readonly #cells = new Map<string, { last: number; entries: Entry[] }>()
  readonly #entries: Entry[] = []
  readonly #values = new Set<Entry>()
  #generation = 0
  get generation() {
    return this.#generation
  }
  #bytes = 0
  #metadata = 0

  constructor(byteLimit = 16 * MiB) {
    if (!Number.isSafeInteger(byteLimit) || byteLimit < 0)
      throw new RangeError('Limite d’octets invalide.')
    this.#limit = byteLimit
  }

  record(cell: Cell, output: Output, inputs: readonly RevisionInput[], options: Options = {}): Revision {
    return this.#append(this.#prepare(cell, output, inputs, options))
  }

  recordMutation(
    target: Cell,
    writer: Cell,
    output: Pick<Output, 'value' | 'ms'> & { emptySchema?: EmptySchema },
    inputs: readonly RevisionInput[],
    operation: SqlMutation['operation'],
    options: Pick<Options, 'runner'> = {},
  ): { target: Revision; writer: Revision } {
    const { value, ms, emptySchema } = output
    if (writer.view || target.view) throw new Error('Une vue DuckDB est en lecture seule.')
    if (writer.type !== 'sql' || writer.id === target.id || !writableTable(target))
      throw new Error('Choisissez une table distincte de la cellule SQL et du fichier lié.')
    if (!writer.dependsOn.includes(target.id))
      throw new Error('Liez la table aux entrées de la cellule SQL avant de la modifier.')
    if (!['UPDATE', 'INSERT', 'DELETE'].includes(operation) || !isTable(value))
      throw new Error('La modification SQL doit produire un tableau.')
    // Les entrées courantes précèdent les lectures historiques de la même table.
    const previousRevision = inputs.find((input) => input.cellId === target.id)?.revision
    if (!previousRevision || previousRevision !== this.#cells.get(target.id)?.last)
      throw new Error('La version de la table a changé. Relancez la modification.')
    // Changer le mode d'une cellule ne transforme pas son ancien aperçu en table.
    if (isTablePreview(this.latest(target.id)))
      throw new Error('Relancez la source avant toute modification. Seul un aperçu est disponible.')

    const rows = value.length
    const revision = previousRevision + 1
    const mutation: Mutation = {
      operation,
      tableId: target.id,
      tableName: target.name,
      previousRevision,
      revision,
      writerId: writer.id,
      writerName: writer.name,
      writerRevision: (this.#cells.get(writer.id)?.last ?? 0) + 1,
      rows,
    }
    const receipt = { table: target.name, operation, previousRevision, revision, rows }
    const change = {
      timestamp: Date.now(),
      engine: writer.engine ?? 'sqlite',
      mutation,
      emptySchema: !rows && emptySchema ? emptyTableSchema(emptySchema) : undefined,
    }
    // Les deux entrées sont validées avant toute éviction ou attribution d’un numéro.
    const table = this.#prepare(target, { value, ms }, inputs, options, change)
    const result = this.#prepare(writer, { value: receipt, ms }, inputs, options, change)
    if (table.details.byteLength + result.details.byteLength > MAX_METADATA)
      throw new Error('Métadonnées de modification trop volumineuses.')
    if (table.value.byteLength + result.value.byteLength > this.#limit)
      throw new Error(
        'La nouvelle version dépasse le budget du registre. Réduisez la taille du tableau.',
      )
    return { target: this.#append(table), writer: this.#append(result) }
  }

  #prepare(
    cell: Cell,
    output: Output,
    inputs: readonly RevisionInput[],
    options: Options,
    change?: {
      timestamp: number
      engine: Cell['engine']
      mutation: Mutation
      emptySchema?: EmptySchema
    },
  ) {
    const cellId = identity(cell.id)
    const previous = this.#cells.get(cellId)
    if (!previous && this.#cells.size >= MAX_CELLS) {
      throw new Error('Trop de cellules distinctes. Effacez le registre avant de continuer.')
    }
    const revision = (previous?.last ?? 0) + 1
    if (!Number.isSafeInteger(revision) || !Number.isFinite(output.ms) || output.ms < 0) {
      throw new Error('Numéro de révision ou durée invalide.')
    }
    const value = encodeValue(output.value)
    const timestamp = change?.timestamp ?? Date.now()
    const mutation = change?.mutation
    const preview = isTablePreview(cell)
    if (
      options.runner &&
      (!/^[a-z][a-z0-9-]{0,47}$/.test(options.runner.id) ||
        !/^[a-f0-9]{64}$/.test(options.runner.version))
    )
      throw new Error('Profil de calcul invalide.')
    const info: Details = {
      mutation,
      lake: options.lake === undefined ? undefined : lakeSnapshot(cell, options.lake),
      emptySchema: mutation?.tableId === cellId ? change?.emptySchema : undefined,
      ...(options.runner ? { runner: { id: options.runner.id, version: options.runner.version } } : {}),
      cellId,
      revision,
      name: cell.name,
      type: cell.type,
      engine:
        change?.engine ??
        (cell.type === 'quality'
          ? 'duckdb'
          : cell.type === 'sql'
            ? (cell.engine ?? 'sqlite')
            : undefined),
      view: cell.view,
      ...(cell.parquet ? { parquet: true } : {}),
      ...(cell.delimited && { delimited: cell.delimited }),
      tabular:
        (!preview && (mutation ? mutation.tableId === cellId : isTable(output.value))) || undefined,
      at: new Date(timestamp).toISOString(),
      ms: output.ms,
      inputs: provenance(inputs),
      calls: callProvenance(cell, inputs, output.calls),
      ...descriptors(output.functions ?? []),
      interactive: options.interactive === true,
      bytes: value.byteLength,
      summary:
        mutation?.writerId === cellId
          ? mutation.operation + ' sur ' + mutation.tableName + ' v' + mutation.revision
          : (preview ? previewLabel(cell) : '') + describe(output.value),
    }
    const details = encoder.encode(JSON.stringify(info))
    if (details.byteLength > MAX_METADATA) throw new Error('Métadonnées de révision trop volumineuses.')
    return { cellId, revision, timestamp, details, value }
  }

  #append({ cellId, revision, timestamp, details, value }: Required<Entry>): Revision {
    const previous = this.#cells.get(cellId)
    const stream = previous ?? { last: 0, entries: [] }
    // Ne jamais réutiliser un numéro si une cellule a perdu tout son historique.
    while (this.#entries.length >= MAX_ENTRIES || this.#metadata + details.byteLength > MAX_METADATA) {
      const oldest = this.#entries.shift()!
      this.#cells.get(oldest.cellId)!.entries.shift()
      this.#metadata -= oldest.details.byteLength
      this.#evict(oldest)
    }
    const entry: Entry = { cellId, revision, timestamp, details }
    if (value.byteLength <= this.#limit) {
      while (this.#bytes + value.byteLength > this.#limit)
        this.#evict(this.#values.values().next().value!)
      entry.value = value
      this.#values.add(entry)
      this.#bytes += value.byteLength
    }
    this.#metadata += details.byteLength
    this.#entries.push(entry)
    stream.entries.push(entry)
    stream.last = revision
    if (!previous) this.#cells.set(cellId, stream)
    this.#generation++
    return view(entry, this.#limit)
  }

  #evict(entry: Entry) {
    if (!entry.value) return
    this.#bytes -= entry.value.byteLength
    this.#values.delete(entry)
    delete entry.value
  }

  history(cellId?: string): readonly Revision[] {
    const entries = cellId === undefined ? this.#entries : (this.#cells.get(cellId)?.entries ?? [])
    return entries
      .slice()
      .reverse()
      .map((entry) => view(entry, this.#limit))
  }

  latest(cellId: string): Revision | undefined {
    const entry = this.#cells.get(cellId)?.entries.at(-1)
    return entry && view(entry, this.#limit)
  }

  get(cellId: string, revision: number): Revision | undefined {
    const stream = this.#cells.get(cellId)
    if (!stream || !Number.isSafeInteger(revision)) return
    // Les évictions retirent uniquement un préfixe de la séquence.
    const entry = stream.entries[stream.entries.length - 1 - (stream.last - revision)]
    return entry && view(entry, this.#limit)
  }

  at(cellId: string, at: string): Revision | undefined {
    const cutoff = Date.parse(at)
    let selected: Entry | undefined
    // Le temps système peut reculer. À date égale, la dernière insertion l’emporte.
    for (const entry of this.#cells.get(cellId)?.entries ?? []) {
      if (entry.timestamp <= cutoff && (!selected || entry.timestamp >= selected.timestamp))
        selected = entry
    }
    return selected && view(selected, this.#limit)
  }

  clear() {
    this.#generation++
    for (const entry of this.#values) this.#evict(entry)
    this.#cells.clear()
    this.#entries.length = 0
    this.#metadata = 0
  }
}
