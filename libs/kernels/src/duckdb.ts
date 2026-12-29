import {
  AsyncDuckDB,
  DuckDBDataProtocol,
  VoidLogger,
  type AsyncDuckDBConnection,
} from '@duckdb/duckdb-wasm'
import {
  Bool,
  DataType,
  Float64,
  Int64,
  Table,
  Utf8,
  makeBuilder,
  tableToIPC,
  type Vector,
} from 'apache-arrow'
import {
  delimitedDiagnostic,
  linkedFileFormat,
  MAX_TABLE_ROWS,
  PREVIEW_ROWS,
} from '@trame/execution-contract'
import { MAX_RESULT, type KernelInputs, type KernelResult } from './protocol'
import { arrowSchema } from './arrowSchema'

const assets = '/kernels/duckdb'
const encoder = new TextEncoder()
type Row = Record<string, unknown>

class ResultLimit extends Error {
  constructor() {
    super('Résultat DuckDB trop volumineux (2 Mio maximum). Utilisez LIMIT ou une agrégation.')
  }
}

function quote(name: string) {
  if (!name || name.includes('\0')) throw new Error('Nom de table ou de colonne DuckDB invalide.')
  return '"' + name.replaceAll('"', '""') + '"'
}

function literal(value: string) {
  return "'" + value.replaceAll("'", "''") + "'"
}

// Arrow compile dynamiquement un prédicat lorsque nullValues est fourni.
// Marquer les valeurs absentes dans le bitmap pour respecter la CSP sans unsafe-eval.
function column<T extends DataType>(values: (T['TValue'] | null)[], type: T): Vector {
  const builder = makeBuilder({ type })
  for (const [i, value] of values.entries()) {
    if (value === null) builder.setValid(i, false)
    else builder.append(value)
  }
  return builder.finish().toVector()
}

function asVector(rows: Row[], key: string): Vector {
  // La conversion en CSV ou la détection automatique de types transformerait "0001" en 1.
  const values = rows.map((row) => (Object.hasOwn(row, key) ? (row[key] ?? null) : null))
  const nonNull = values.filter((x) => x !== null)
  if (nonNull.length && nonNull.every((x) => typeof x === 'number')) {
    if (nonNull.some((x) => !Number.isFinite(x) || (Number.isInteger(x) && !Number.isSafeInteger(x)))) {
      throw new Error('Nombre hors plage dans « ' + key + ' ». Fournissez les grands entiers en texte.')
    }
    const numbers = values as (number | null)[]
    if (nonNull.every(Number.isInteger))
      return column(
        numbers.map((v) => (v === null ? null : BigInt(v))),
        new Int64(),
      )
    return column(numbers, new Float64())
  }
  if (nonNull.length && nonNull.every((x) => typeof x === 'boolean'))
    return column(values as (boolean | null)[], new Bool())
  return column(
    values.map((v) => (v === null || typeof v === 'string' ? v : JSON.stringify(v))),
    new Utf8(),
  )
}

async function insertRows(conn: AsyncDuckDBConnection, index: number, name: string, rows: Row[]) {
  const keys = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(row)) keys.add(key)
    if (keys.size > 512 || keys.size * rows.length > 500_000)
      throw new Error('Table JSON trop large pour DuckDB. Limitez-la à 512 colonnes et 500 000 valeurs.')
  }
  if (!rows.length) {
    await conn.query('CREATE TABLE ' + quote(name) + ' ("_empty" VARCHAR)')
    return
  }
  if (!keys.size) keys.add('_empty')
  const columns = [...keys]
  if (new Set(columns.map((key) => key.toLowerCase())).size !== columns.length)
    throw new Error('Des noms de colonnes ne diffèrent que par la casse.')
  // Ne jamais passer d’identifiant fourni par le carnet au générateur SQL de l’adaptateur Arrow.
  const vectors = Object.fromEntries(columns.map((key, i) => ['c' + i, asVector(rows, key)]))
  const table = '_trame_input_' + index
  await conn.insertArrowFromIPCStream(tableToIPC(new Table(vectors), 'stream'), {
    name: table,
    create: true,
  })
  const fields = columns.map((key, i) => 'c' + i + ' AS ' + quote(key)).join(', ')
  await conn.query('CREATE VIEW ' + quote(name) + ' AS SELECT ' + fields + ' FROM ' + table)
}

function decimal(raw: string, scale: number) {
  const negative = raw.startsWith('-')
  const digits = negative ? raw.slice(1) : raw
  const padded = digits.padStart(scale + 1, '0')
  const text = scale ? (negative ? '-' : '') + padded.slice(0, -scale) + '.' + padded.slice(-scale) : raw
  const number = Number(text)
  return (scale ? digits.length <= 15 : Number.isSafeInteger(number)) ? number : text
}

function jsonValue(value: unknown, type: DataType): unknown {
  if (value == null) return null
  if (DataType.isDecimal(type)) return decimal(String(value), type.scale)
  if (DataType.isTime(type)) {
    // Arrow encode le temps depuis minuit en secondes, millisecondes, µs ou ns.
    const digits = type.unit * 3
    const raw = String(value).padStart(digits + 1, '0')
    const seconds = Number(raw.slice(0, raw.length - digits))
    const clock = new Date(seconds * 1000).toISOString().slice(11, 19)
    return digits ? clock + '.' + raw.slice(-digits) : clock
  }
  if (typeof value === 'bigint')
    return Number.isSafeInteger(Number(value)) ? Number(value) : String(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Valeur DuckDB non finie.')
    if (DataType.isDate(type)) return new Date(value).toISOString().slice(0, 10)
    if (DataType.isTimestamp(type)) return new Date(value).toISOString()
    if (Number.isInteger(value) && !Number.isSafeInteger(value))
      throw new Error('Nombre DuckDB hors plage. Utilisez CAST(... AS VARCHAR).')
    return value
  }
  if (typeof value === 'string' && value.length > MAX_RESULT) throw new ResultLimit()
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (DataType.isList(type) || DataType.isFixedSizeList(type)) {
    if ((value as Vector).length > MAX_RESULT / 2) throw new ResultLimit()
    return Array.from(value as Vector, (item) => jsonValue(item, type.children[0].type))
  }
  if (DataType.isStruct(type))
    return Object.fromEntries(
      type.children.map((field) => [field.name, jsonValue((value as Row)[field.name], field.type)]),
    )
  if (value instanceof Uint8Array && value.length < MAX_RESULT / 2) return Array.from(value)
  throw new Error('Type DuckDB non pris en charge. Utilisez CAST(... AS VARCHAR).')
}

async function query(
  conn: AsyncDuckDBConnection,
  source: string,
  allowPreview: boolean,
): Promise<KernelResult> {
  const reader = await conn.send(source, true)
  await reader.open()
  const fields = reader.schema.fields
  if (new Set(fields.map((f) => f.name)).size !== fields.length)
    throw new Error('Plusieurs colonnes portent le même nom. Utilisez AS pour les distinguer.')
  const schema = arrowSchema(fields)
  const value: Row[] = []
  let size = 2
  try {
    for await (const batch of reader) {
      const vectors = fields.map((_, i) => batch.getChildAt(i)!)
      for (let row = 0; row < batch.numRows; row++) {
        // Seule la présence d’une ligne supplémentaire prouve que le résultat est incomplet.
        if (allowPreview && value.length === MAX_TABLE_ROWS) throw new ResultLimit()
        const record = Object.fromEntries(
          fields.map((f, i) => [f.name, jsonValue(vectors[i].get(row), f.type)]),
        )
        size += encoder.encode(JSON.stringify(record)).length + (value.length ? 1 : 0)
        if (size > MAX_RESULT) throw new ResultLimit()
        value.push(record)
      }
    }
  } catch (error) {
    if (!allowPreview || !(error instanceof ResultLimit)) throw error
    if (!value.length) throw new Error('Première ligne trop volumineuse (2 Mio maximum).')
    return { value: value.slice(0, PREVIEW_ROWS), stdout: '', truncated: true, schema }
  }
  return { value, stdout: '', schema }
}

async function configure(
  db: AsyncDuckDB,
  conn: AsyncDuckDBConnection,
  files: Record<string, File>,
  source: string,
) {
  await conn.query(`
    SET threads = 1;
    SET memory_limit = '192MB';
    SET max_temp_directory_size = '0B';
    SET autoinstall_known_extensions = false;
    SET autoload_known_extensions = false;
    SET allow_community_extensions = false;
  `)
  const entries = Object.entries(files).map(([name, file], index) => {
    // Seule l’extension détermine le lecteur. Le nom d’origine ne passe jamais dans le SQL.
    const format = linkedFileFormat(file.name)
    return { name, file, format, path: '_trame_file_' + index + '.' + format }
  })
  // Ce test décide seulement du préchargement. Ni le nom de l'extension ni
  // l'adresse du dépôt ne proviennent du SQL. DuckDB vérifie les signatures.
  const parquet = entries.some(({ format }) => format === 'parquet')
  const json = /\bjson_(?:de)?serialize_sql\b/i.test(source)
  if (parquet || json) {
    const repository = new URL(assets, self.location.origin).href
    await conn.query('SET custom_extension_repository = ' + literal(repository))
    if (parquet) await conn.query('LOAD parquet')
    if (json) await conn.query('LOAD json')
  }
  if (entries.length) {
    for (const { file, path } of entries)
      await db.registerFileHandle(path, file, DuckDBDataProtocol.BROWSER_FILEREADER, true)
    const paths = entries.map(({ path }) => literal(path))
    await conn.query('SET allowed_paths = [' + paths.join(',') + ']')
  }
  await conn.query('SET enable_external_access = false; SET lock_configuration = true')
  for (const { name, format, path } of entries) {
    const delimiter = format === 'tsv' ? ", delim = '\t'" : ''
    const reader =
      format === 'parquet'
        ? 'read_parquet(' + literal(path) + ')'
        : `read_csv(${literal(path)}, header = true, auto_detect = true, parallel = false, compression = 'none', encoding = 'utf-8'${delimiter})`
    await conn.query('CREATE VIEW ' + quote(name) + ' AS SELECT * FROM ' + reader)
  }
}

/** Une instance en mémoire et son worker sont détruits à la fin de chaque cellule. */
export async function runDuckDB(
  source: string,
  inputs: KernelInputs,
  files: Record<string, File> = {},
  allowPreview = false,
): Promise<KernelResult> {
  const worker = new Worker(assets + '/duckdb-browser-eh.worker.js')
  const db = new AsyncDuckDB(new VoidLogger(), worker)
  try {
    await db.instantiate(assets + '/duckdb-eh.wasm')
    await db.open({
      maximumThreads: 1,
      allowUnsignedExtensions: false,
      opfs: { fileHandling: 'manual' },
      query: { castBigIntToDouble: false, castDecimalToDouble: false },
    })
    const conn = await db.connect()
    try {
      await configure(db, conn, files, source)
      let index = 0
      for (const [name, rows] of Object.entries(inputs)) {
        if (Array.isArray(rows) && rows.every((r) => r && typeof r === 'object' && !Array.isArray(r)))
          await insertRows(conn, index++, name, rows)
      }
      return await query(conn, source, allowPreview)
    } catch (error) {
      if (Object.values(files).some((file) => linkedFileFormat(file.name) !== 'parquet')) {
        const diagnostic = delimitedDiagnostic(error instanceof Error ? error.message : String(error))
        if (diagnostic) throw new Error(diagnostic)
      }
      throw error
    } finally {
      await conn.close()
    }
  } finally {
    await db.terminate()
  }
}
