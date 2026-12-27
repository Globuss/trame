import initSqlJs, { type Database, type SqlValue } from 'sql.js'
import type { KernelInputs, KernelResult } from './protocol'
import { MAX_RESULT } from './protocol'

function identifier(name: string) {
  if (name.includes('\0')) throw new Error('Un nom de table ou de colonne contient un octet nul.')
  return '"' + name.replaceAll('"', '""') + '"'
}

function bindValue(value: unknown): SqlValue {
  if (value == null) return null
  if (typeof value === 'string' || typeof value === 'number') return value
  if (typeof value === 'boolean') return Number(value)
  return JSON.stringify(value)
}

function insertTable(db: Database, name: string, rows: Record<string, unknown>[]) {
  const columns = new Set<string>()
  for (const row of rows) {
    for (const key of Object.keys(row)) columns.add(key)
  }
  // SQLite demande au moins une colonne, même pour COUNT(*) sur une liste vide.
  if (!columns.size) columns.add('_empty')
  const keys = [...columns]
  const table = identifier(name)
  // Une table temporaire peut masquer une table persistante sans jamais la remplacer.
  db.run(`CREATE TEMP TABLE ${table} (${keys.map(identifier).join(',')})`)
  if (!rows.length) return

  const insert = db.prepare(`INSERT INTO temp.${table} VALUES (${keys.map(() => '?').join(',')})`)
  try {
    for (const row of rows) {
      insert.run(keys.map((key) => (Object.hasOwn(row, key) ? bindValue(row[key]) : null)))
    }
  } finally {
    insert.free()
  }
}

export async function createDatabase(wasmPath: string) {
  const SQL = await initSqlJs({ locateFile: () => wasmPath })
  return new SQL.Database()
}
export async function runSql(
  source: string,
  inputs: KernelInputs,
  wasmPath: string,
  runtime?: Database,
): Promise<KernelResult> {
  const db = runtime ?? (await createDatabase(wasmPath))
  const injected: string[] = []
  try {
    db.run('SAVEPOINT trame_inputs')
    try {
      for (const [name, rows] of Object.entries(inputs)) {
        if (
          Array.isArray(rows) &&
          rows.every((row) => row && typeof row === 'object' && !Array.isArray(row))
        ) {
          insertTable(db, name, rows)
          injected.push(name)
        }
      }
      db.run('RELEASE trame_inputs')
    } catch (error) {
      db.run('ROLLBACK TO trame_inputs; RELEASE trame_inputs')
      injected.length = 0
      throw error
    }

    let value: Record<string, unknown>[] = []
    for (const statement of db.iterateStatements(source)) {
      const columns = statement.getColumnNames()
      if (new Set(columns).size !== columns.length) {
        throw new Error('Plusieurs colonnes portent le même nom. Utilisez AS pour les distinguer.')
      }
      if (columns.length) value = []
      let size = 0
      while (statement.step()) {
        const values = statement.get()
        const row = Object.fromEntries(
          columns.map((key, index) => {
            const item = values[index]
            if (typeof item === 'number' && !Number.isFinite(item))
              throw new Error('Valeur SQL non finie.')
            return [key, item instanceof Uint8Array ? Array.from(item) : item]
          }),
        )
        size += JSON.stringify(row).length + 1
        if (size > MAX_RESULT)
          throw new Error('Résultat SQL trop volumineux. Utilisez LIMIT ou une agrégation.')
        value.push(row)
      }
    }
    if (runtime) {
      // Un DROP dans une transaction laissée ouverte serait annulé par un ROLLBACK
      // dans une cellule ultérieure. sql.js n'expose pas sqlite3_get_autocommit.
      try {
        db.run('BEGIN')
      } catch {
        db.run('ROLLBACK')
        throw new Error('Terminez la transaction avec COMMIT ou ROLLBACK dans la même cellule.')
      }
      db.run('ROLLBACK')
    }
    return { value, stdout: '' }
  } finally {
    if (runtime) {
      for (const name of injected) db.run('DROP TABLE IF EXISTS temp.' + identifier(name))
    } else db.close()
  }
}
