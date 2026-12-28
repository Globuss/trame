import initSqlJs, { type Database, type SqlValue, type Statement } from 'sql.js'
import { jsonTable } from '@/lib/jsonTables'
import { checkDimensions, maxTableBytes, maxUploadBytes, type Row, type Table } from '@/lib/tableBounds'

export type SqliteTable = {
  name: string
  rowCount: number
  columns: number
  warnings: string[]
  read: (limit?: number) => Table
}

const signature = new TextEncoder().encode('SQLite format 3\0')
const unreadable = 'Base SQLite illisible. Choisissez une copie complète, non chiffrée, de la base.'
const reserved = new Set(['__proto__', 'constructor', 'prototype'])
const maxTables = 200
class CatalogueError extends Error {}

// Les déclarations de sql.js ne décrivent pas encore l’option useBigInt.
type ExactStatement = Statement & {
  get(params: undefined, options: { useBigInt: true }): (SqlValue | bigint)[]
}

function scalar(value: SqlValue | bigint) {
  if (typeof value === 'bigint')
    return Number.isSafeInteger(Number(value)) ? Number(value) : String(value)
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Un nombre est hors plage.')
  if (value instanceof Uint8Array)
    throw new Error(
      'Les données binaires (BLOB) ne sont pas prises en charge. Exportez les colonnes utiles.',
    )
  return value
}

function readRows(db: Database, identifier: string, limit: number) {
  const rows: Row[] = []
  const sql = `SELECT * FROM main.${identifier} NOT INDEXED LIMIT ?`
  const query = db.prepare(sql, [limit]) as ExactStatement
  try {
    const keys = query.getColumnNames()
    let size = 0
    while (query.step()) {
      const values = query.get(undefined, { useBigInt: true })
      const row = Object.fromEntries(keys.map((key, index) => [key, scalar(values[index])]))
      // Une valeur DEFAULT peut être répétée bien plus souvent que dans le fichier.
      size += JSON.stringify(row).length + 1
      if (size > maxTableBytes) throw new Error('Le tableau converti dépasse 2 Mio.')
      rows.push(row)
    }
    return rows
  } finally {
    query.free()
  }
}

function inspectTable(db: Database, name: string, columns: number, warnings: string[]): SqliteTable {
  const identifier = '"' + name.replaceAll('"', '""') + '"'
  checkDimensions(1, columns)
  const info = db.exec(`PRAGMA main.table_xinfo(${identifier})`)[0]
  for (const column of info.values) {
    if (column[info.columns.indexOf('hidden')] !== 0)
      throw new Error('Les tables avec colonnes calculées ne sont pas prises en charge.')
    const key = column[info.columns.indexOf('name')]
    if (
      typeof key !== 'string' ||
      !key.trim() ||
      key.length > 256 ||
      key.includes('\0') ||
      reserved.has(key)
    )
      throw new Error('Nom de colonne invalide ou réservé.')
  }
  const rowCount = Number(db.exec(`SELECT count(*) FROM main.${identifier}`)[0].values[0][0])
  if (!rowCount) throw new Error('Cette table est vide.')
  checkDimensions(rowCount + 1, columns)
  return {
    name,
    columns,
    rowCount,
    warnings,
    read(limit = rowCount) {
      try {
        return jsonTable(name, readRows(db, identifier, limit))
      } catch (error) {
        if (error instanceof Error) throw new Error('Table « ' + name + ' ». ' + error.message)
        throw error
      }
    },
  }
}

function catalogue(db: Database, warnings: string[]) {
  const tables: SqliteTable[] = []
  const skipped: string[] = []
  const list = db.prepare('PRAGMA main.table_list')
  try {
    while (list.step()) {
      const [, name, kind, columns] = list.get()
      if (typeof name !== 'string' || /^sqlite_/i.test(name) || kind === 'shadow') continue
      if (tables.length + skipped.length >= maxTables)
        throw new CatalogueError('Cette base contient plus de 200 tables ou vues.')
      if (!name.trim() || name.length > 256 || name.includes('\0')) {
        skipped.push('Nom de table invalide ou trop long.')
        continue
      }
      if (kind !== 'table') {
        skipped.push((kind === 'view' ? 'Vue' : 'Table virtuelle') + ' « ' + name + ' » ignorée.')
        continue
      }
      try {
        tables.push(inspectTable(db, name, Number(columns), warnings))
      } catch (error) {
        if (!(error instanceof Error)) throw error
        skipped.push('Table « ' + name + ' » ignorée. ' + error.message)
      }
    }
  } finally {
    list.free()
  }
  if (!tables.length)
    throw new CatalogueError('Aucune table SQLite à importer. ' + (skipped[0] ?? 'La base est vide.'))
  return { tables: tables.sort((a, b) => a.name.localeCompare(b.name, 'fr')), skipped }
}

export async function readSqlite(file: File) {
  if (file.size > maxUploadBytes) throw new Error('La base SQLite dépasse 5 Mio.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes.length < 100 || !signature.every((byte, i) => bytes[i] === byte)) throw new Error(unreadable)
  const warnings =
    bytes[18] === 2
      ? [
          'Le journal WAL n’est pas inclus. Utilisez une sauvegarde SQLite pour retrouver les dernières modifications.',
        ]
      : []
  const SQL = await initSqlJs({ locateFile: () => '/kernels/sql/sql-wasm.wasm' })
  const db = new SQL.Database(bytes)
  try {
    db.run('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON')
    return { ...catalogue(db, warnings), close: () => db.close() }
  } catch (error) {
    db.close()
    if (error instanceof CatalogueError) throw error
    throw new Error(unreadable)
  }
}
