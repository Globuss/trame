import { callProvenance, declaredTypes, type RevisionCall } from './calls'
import type { CallSummary, PublishedFunction } from '../../execution-contract/src/functions'
import {
  isTableTransfer,
  type LakeRevision,
  type TableSchema,
  type TableTransfer,
} from '../../execution-contract/src/tables'
import { describeResource, isTable, type Resource } from './catalog'
import { emptyTableSchema, reusableEmptySchema, type EmptySchema } from './emptyTable'
import { parseQuality } from './quality'
import type { SqlMutation } from './sqlTables'
import { isLakeId, isTablePreview, linkedFormat, linkedLabel, type Cell, type CellType } from './types'

export type RevisionInput = { cellId: string; revision: number }
export type RevisionFunction = PublishedFunction

type Runner = { id: string; version: string }
type Output = {
  value: unknown
  ms: number
  functions?: readonly RevisionFunction[]
  calls?: readonly CallSummary[]
  schema?: TableSchema
  transfer?: TableTransfer
}
type LakeSnapshot = LakeRevision & { previousVersion?: number }
type Options = {
  interactive?: boolean
  runner?: Runner
  lake?: LakeSnapshot & { total?: number }
  activeView?: Pick<Cell, 'id' | 'type' | 'view' | 'name'> & { lake?: LakeRevision }
}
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
type Catalog = {
  resource: Resource
  emptySchema?: EmptySchema
  transfer?: TableTransfer & RevisionInput
}
type Details = {
  runner?: Runner
  lake?: LakeSnapshot
  mutation?: Mutation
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

export type Revision = Details &
  Catalog & {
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

export function writableTable(cell: Cell) {
  return !isTablePreview(cell) && (cell.type === 'data' || cell.type === 'sql')
}

function previewLabel(cell: Cell) {
  if (cell.lakeId) return 'Aperçu de la table DuckLake, '
  const file = linkedLabel(cell)
  return file ? 'Aperçu du fichier ' + file + ', ' : 'Aperçu de la vue, '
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
  catalog: Uint8Array
  metadataBytes: number
  value?: Uint8Array
}

// Les listes d’historique ne décodent aucun tableau avant lecture de sa valeur.
// Une vue déjà renvoyée perd elle aussi l’accès aux octets évincés.
function view(entry: Entry, limit: number): Revision {
  const details: Details = JSON.parse(decoder.decode(entry.details))
  const reason = details.bytes > limit ? 'oversized' : 'evicted'
  // Les noms de colonnes peuvent contenir des littéraux SQL. Ne décoder
  // ces champs qu'à la demande, hors sérialisation implicite des révisions.
  let decoded: Catalog | undefined
  const catalog = (): Catalog => (decoded ??= JSON.parse(decoder.decode(entry.catalog)))
  const result = !entry.value
    ? { ...details, available: false, reason }
    : {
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
  return Object.defineProperties(result, {
    resource: { get: () => catalog().resource },
    emptySchema: { get: () => catalog().emptySchema ?? reusableEmptySchema(catalog().resource) },
    transfer: { get: () => catalog().transfer },
  }) as Revision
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
    output: Pick<Output, 'value' | 'ms' | 'schema'> & { emptySchema?: EmptySchema },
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
    const table = this.#prepare(target, { value, ms, schema: output.schema }, inputs, options, change)
    const result = this.#prepare(writer, { value: receipt, ms }, inputs, options, change)
    if (table.metadataBytes + result.metadataBytes > MAX_METADATA)
      throw new Error('Métadonnées de modification trop volumineuses.')
    if (table.value.byteLength + result.value.byteLength > this.#limit)
      throw new Error(
        'La nouvelle version dépasse le budget du registre. Réduisez la taille du tableau.',
      )
    return { target: this.#append(table), writer: this.#append(result) }
  }

  #transfer(
    cell: Cell,
    inputs: readonly RevisionInput[],
    receipt: TableTransfer,
    active?: Options['activeView'],
  ) {
    if (cell.type !== 'python' || !isTableTransfer(receipt))
      throw new Error('Reçu de transfert invalide.')
    const sources = inputs.filter(({ cellId, revision }) => {
      if (!cell.dependsOn.includes(cellId)) return false
      // La fiche d'une vue encore active peut avoir expiré avant sa relecture.
      // Seul le dernier résultat de cette même cellule peut alors la désigner.
      const current =
        active?.id === cellId && this.#cells.get(cellId)?.last === revision ? active : undefined
      const source = this.get(cellId, revision) ?? current
      return (
        source?.view &&
        source.type === 'sql' &&
        source.name === receipt.name &&
        source.lake?.tableId === receipt.lake?.tableId &&
        source.lake?.version === receipt.lake?.version
      )
    })
    if (sources.length !== 1)
      throw new Error('La vue transmise ne correspond pas aux entrées de ce calcul.')
    const { name, rows, bytes, schema, lake } = receipt
    return {
      ...sources[0],
      name,
      rows,
      bytes,
      schema,
      ...(lake && { lake: { tableId: lake.tableId, version: lake.version } }),
    }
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
    const sources = provenance(inputs)
    const emptySchema = mutation?.tableId === cellId ? change?.emptySchema : undefined
    const resource: Resource =
      mutation?.writerId === cellId
        ? { kind: 'write' }
        : describeResource(cell, output.value, output.schema, options.lake?.total, emptySchema)
    const description: Catalog = {
      resource,
      emptySchema,
      transfer:
        output.transfer === undefined
          ? undefined
          : this.#transfer(cell, sources, output.transfer, options.activeView),
    }
    const info: Details = {
      mutation,
      // La table source et la vue ont des compteurs indépendants.
      // Garder l'instantané du transfert même si la vue expire ensuite.
      lake: options.lake === undefined ? description.transfer?.lake : lakeSnapshot(cell, options.lake),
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
      tabular: (resource.kind === 'table' && resource.storage === 'inline') || undefined,
      at: new Date(timestamp).toISOString(),
      ms: output.ms,
      inputs: sources,
      calls: callProvenance(cell, inputs, output.calls),
      ...descriptors(output.functions ?? []),
      interactive: options.interactive === true,
      bytes: value.byteLength,
      summary:
        mutation?.writerId === cellId
          ? mutation.operation + ' sur ' + mutation.tableName + ' v' + mutation.revision
          : resource.kind === 'array'
            ? resource.length + (resource.length > 1 ? ' éléments' : ' élément')
            : (preview ? previewLabel(cell) : '') + describe(output.value),
    }
    const details = encoder.encode(JSON.stringify(info))
    const catalog = encoder.encode(JSON.stringify(description))
    const metadataBytes = details.byteLength + catalog.byteLength
    if (metadataBytes > MAX_METADATA) throw new Error('Métadonnées de révision trop volumineuses.')
    return { cellId, revision, timestamp, details, catalog, metadataBytes, value }
  }

  #append(prepared: Required<Entry>): Revision {
    const { cellId, revision, value, metadataBytes } = prepared
    const previous = this.#cells.get(cellId)
    const stream = previous ?? { last: 0, entries: [] }
    // Ne jamais réutiliser un numéro si une cellule a perdu tout son historique.
    while (this.#entries.length >= MAX_ENTRIES || this.#metadata + metadataBytes > MAX_METADATA) {
      const oldest = this.#entries.shift()!
      this.#cells.get(oldest.cellId)!.entries.shift()
      this.#metadata -= oldest.metadataBytes
      this.#evict(oldest)
    }
    const entry: Entry = { ...prepared, value: undefined }
    if (value.byteLength <= this.#limit) {
      while (this.#bytes + value.byteLength > this.#limit)
        this.#evict(this.#values.values().next().value!)
      entry.value = value
      this.#values.add(entry)
      this.#bytes += value.byteLength
    }
    this.#metadata += metadataBytes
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
