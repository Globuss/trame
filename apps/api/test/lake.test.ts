import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { MAX_LAKE_FILE, MAX_LAKE_HEADER } from '@trame/execution-contract'
import { createApp } from '../src/app'
import { VersionedTables, type TableStorage } from '../src/lake/application/tables'
import { parseRequest, lakeResult } from '../src/lake/domain/protocol'
import { tableStorage } from '../src/lake/infrastructure/ducklake'
import { PrivateStaging } from '../src/runners/infrastructure/staging'

const id = randomUUID()
const image = 'sha256:' + 'c'.repeat(64)
const ok = { version: 2, versions: [2, 1], total: 5120000, columns: ['nature'], rows: [{ nature: 'S' }] }
const read = { id, action: 'read' } as const
const replace = {
  id,
  action: 'replace',
  column: 'nature',
  from: 'L',
  to: 'LOL',
  expected: 2,
  operationId: randomUUID(),
} as const

function frame(data: unknown, content = '') {
  const header = Buffer.from(JSON.stringify(data))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(header.length)
  return Buffer.concat([length, header, Buffer.from(content)])
}

async function serve(t: TestContext, tables?: TableStorage) {
  const app = await createApp({}, fetch, undefined, { tables })
  await app.listen(0, '127.0.0.1')
  t.after(() => app.close())
  const origin = await app.getUrl()
  const url = origin + '/api/lake'
  function post(payload: unknown, overrides: Record<string, string> = {}, raw?: Buffer) {
    return fetch(url, {
      method: 'POST',
      headers: { origin, 'Content-type': 'application/octet-stream', 'X-Trame-Run': '1', ...overrides },
      body: raw ?? frame(payload),
    })
  }
  return { url, post }
}

test('la copie persistante exige une image immuable et un serveur local explicite', async (t) => {
  assert.equal(tableStorage({}), undefined)
  assert.throws(() => tableStorage({ TRAME_LAKE_IMAGE: 'latest' }))
  assert.throws(() => tableStorage({ TRAME_LAKE_IMAGE: image, HOST: '0.0.0.0' }))
  const { url, post } = await serve(t)
  assert.deepEqual(await (await fetch(url)).json(), { enabled: false })
  assert.equal((await post(read)).status, 503)
})

test('lecture et suppression sont explicites, la clé et les erreurs privées restent hors des réponses', async (t) => {
  const events: string[] = []
  const { url, post } = await serve(t, {
    async run(key, command, file) {
      assert.equal(key, id)
      assert.equal(file, undefined)
      assert.ok(!('id' in command))
      events.push(command.action)
      if (command.action === 'replace') throw new Error('données confidentielles ' + id)
      return ok
    },
    async remove(key) {
      assert.equal(key, id)
      events.push('remove')
    },
  })
  const info = await fetch(url)
  assert.equal(info.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await info.json(), { enabled: true })
  assert.equal((await post(read, { origin: 'https://example.org' })).status, 403)
  assert.equal((await post(read, { 'X-Trame-Run': '0' })).status, 403)
  assert.equal((await post(read, { 'Content-type': 'application/json' })).status, 415)
  assert.equal((await post({ ...read, path: '/lake' })).status, 400)
  assert.equal((await post(read, {}, frame(read, 'x'))).status, 400)
  const length = Buffer.alloc(5)
  length.writeUInt32BE(MAX_LAKE_HEADER + 1)
  assert.equal((await post(read, {}, length)).status, 413)
  assert.deepEqual(await (await post(read)).json(), ok)
  const error = await post(replace)
  assert.equal(error.status, 502)
  const message = await error.text()
  assert.ok(!message.includes(id) && !message.includes('confidentielles'))
  assert.deepEqual(await (await post({ id, action: 'remove' })).json(), { removed: true })
  assert.deepEqual(events, ['read', 'replace', 'remove'])
})

test('le protocole interdit chemins, scripts en écriture et versions ambiguës', () => {
  const upload = { id, action: 'import', format: 'csv' }
  assert.deepEqual(parseRequest(upload, MAX_LAKE_FILE), upload)
  assert.throws(() => parseRequest(upload, MAX_LAKE_FILE + 1))
  assert.throws(() => parseRequest({ ...upload, format: 'zip' }, 20))
  assert.throws(() => parseRequest({ ...upload, path: 'ventes.csv' }, 20))
  for (const value of [
    { ...read, id: '../ventes' },
    { ...read, version: 0 },
    { ...read, sql: ' '.repeat(5) },
    { ...read, sql: 'X'.repeat(16385) },
    { ...replace, sql: 'UPDATE donnees' },
    { ...replace, expected: 1.5 },
    { ...replace, operationId: 'token' },
    { ...replace, column: 'prix\0' },
    { ...replace, from: undefined },
    { ...replace, from: false },
    { ...replace, from: 0 },
    { ...replace, to: null },
    { ...replace, to: 'L' },
    { id, action: 'remove', path: 'x' },
  ])
    assert.throws(() => parseRequest(value, 0))
  assert.deepEqual(parseRequest(replace, 0), replace)
  for (const from of [null, 'NULL', '', '0']) {
    const change = { ...replace, from }
    assert.deepEqual(parseRequest(change, 0), change)
  }
  for (const invalid of [
    { ...ok, versions: [1, 2] },
    { ...ok, versions: [2, 2] },
    { ...ok, total: -1 },
    { ...ok, rows: Array(51).fill({}) },
  ])
    assert.throws(() => lakeResult(Buffer.from(JSON.stringify(invalid)), read))
  assert.throws(() => lakeResult(Buffer.from(JSON.stringify(ok)), { ...read, version: 1 }))
  assert.throws(() => lakeResult(Buffer.from(JSON.stringify(ok)), replace))
})

test('les instantanés suivent les versions, sans identifiant privé ni métadonnées arbitraires', () => {
  const first = { version: 1, at: '2026-03-01T10:00:00.001Z' }
  const second = { version: 2, at: '2026-03-01T10:01:00.005Z', changed: 1 }
  const decode = (snapshots?: unknown) =>
    lakeResult(Buffer.from(JSON.stringify({ ...ok, snapshots })), read)
  assert.equal(decode().snapshots, undefined)
  assert.deepEqual(decode([second, first]).snapshots, [second, first])
  for (const invalid of [
    null,
    [],
    [second],
    [first, second],
    [null, first],
    [{ ...second, at: '2026-02-31T10:01:00.005Z' }, first],
    [{ ...second, at: 'hier' }, first],
    [{ ...second, changed: -1 }, first],
    [{ ...second, changed: '1' }, first],
    [{ ...second, operationId: id }, first],
  ])
    assert.throws(() => decode(invalid))
})

test('seule une requête de cellule peut nommer la table et recevoir un aperçu tronqué', () => {
  const query = { ...read, alias: 'ventes_2', version: 2, sql: 'SELECT * FROM ventes_2' }
  assert.throws(() => parseRequest({ ...query, exportRelation: true }, 0))
  assert.deepEqual(parseRequest(query, 0), query)
  for (const alias of [null, 1, '', 't'.repeat(65), 'import', 'T', 't.a', 't"']) {
    assert.throws(() => parseRequest({ ...query, alias }, 0))
  }
  assert.throws(() => parseRequest({ ...read, alias: 'ventes' }, 0))
  assert.throws(() => parseRequest({ ...replace, alias: 'ventes' }, 0))
  const sample = { ...ok, truncated: true }
  const bytes = Buffer.from(JSON.stringify(sample))
  assert.equal(lakeResult(bytes, query).truncated, true)
  assert.throws(() => lakeResult(bytes, { ...read, sql: 'FROM donnees' }))
  for (const invalid of [
    { ...sample, rows: [] },
    { ...sample, rows: Array(51).fill({}) },
    { ...sample, truncated: 'yes' },
    { ...sample, changed: 1 },
  ])
    assert.throws(() => lakeResult(Buffer.from(JSON.stringify(invalid)), query))
})

test('une projection DuckLake peut renvoyer son propre schéma, distinct des colonnes physiques', () => {
  const query = { ...read, version: 2, alias: 'ventes', sql: 'SELECT count(*) AS nb FROM ventes' }
  const schema = { format: 'duckdb', columns: [{ name: 'nb', type: 'BIGINT' }] }
  const decode = (fields: unknown) =>
    lakeResult(Buffer.from(JSON.stringify({ ...ok, rows: [{ nb: 16 }], schema: fields })), query)
  assert.deepEqual(decode(schema).schema, schema)
  assert.equal(decode(undefined).schema, undefined)
  for (const invalid of [
    { ...schema, format: 'arrow' },
    { ...schema, columns: [{ name: 'nature', type: 'VARCHAR' }] },
    { ...schema, id },
  ])
    assert.throws(() => decode(invalid))
})

test('une nouvelle opération attend la libération de la table après interruption', async () => {
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  const tables = new VersionedTables(new PrivateStaging(), {
    async run() {
      await pause
      return ok
    },
    async remove() {},
  })
  const payload = frame(read)
  async function* chunks() {
    yield payload.subarray(0, 2)
    yield payload.subarray(2)
  }
  const run = () => tables.run(chunks(), payload.length, AbortSignal.timeout(1000))
  const first = run()
  await assert.rejects(run(), { problem: 'busy' })
  release()
  await first
  assert.deepEqual(await run(), ok)
})
