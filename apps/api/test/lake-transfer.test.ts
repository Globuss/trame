import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, writeFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import { createApp } from '../src/app'
import type { TableStorage } from '../src/lake/application/tables'
import type { RunnerJob } from '../src/runners/application/ports'
import { MiB, profiles } from '../src/runners/domain/profiles'

const image = 'sha256:' + 'c'.repeat(64)
const env = {
  TRAME_RUNNERS: JSON.stringify([
    {
      id: 'analyse',
      label: 'Analyse',
      images: { duckdb: image, python: image },
      materializeViews: true,
      cpus: 1,
      memoryMiB: 512,
      timeoutMs: 10000,
      maxFileMiB: 1,
    },
  ]),
}
const [profile] = profiles(env)
const id = randomUUID()
const tableId = createHash('sha256')
  .update('trame:table:v1/' + id)
  .digest('hex')
const lake = { id, tableId, version: 2, alias: 'donnees' }
const relation = { name: 'ventes', source: 'SELECT prix FROM donnees', inputs: {}, lake }
const request = {
  profile: profile.id,
  version: profile.version,
  language: 'python',
  source: 'ventes.count("*")',
  inputs: { facteur: 3 },
  files: [],
  relation,
}
const schema = { format: 'duckdb', columns: [{ name: 'prix', type: 'DECIMAL(14,2)' }] }
const receipt = { value: null, stdout: '', rows: 500000, schema, version: 2 }
const parquet = Buffer.from('PAR1projectionPAR1')
const encode = (value: unknown) => Buffer.from(JSON.stringify(value))

async function serve(t: TestContext, project?: TableStorage['project']) {
  const jobs: RunnerJob[] = []
  const tables: TableStorage | undefined = project && {
    async run() {
      throw new Error('Une lecture JSON est interdite')
    },
    async remove() {},
    project,
  }
  const app = await createApp(env, fetch, undefined, {
    tables,
    runner: {
      async ready() {
        return true
      },
      async execute(job) {
        jobs.push(job)
        return encode({ value: 42, stdout: '' })
      },
    },
  })
  await app.listen(0, '127.0.0.1')
  t.after(() => app.close())
  const origin = await app.getUrl()
  function post(payload: unknown, url = '/api/runners/run') {
    const metadata = encode(payload)
    const length = Buffer.alloc(4)
    length.writeUInt32BE(metadata.length)
    return fetch(origin + url, {
      method: 'POST',
      headers: { origin, 'X-Trame-Run': '1', 'Content-type': 'application/octet-stream' },
      body: Buffer.concat([length, metadata]),
    })
  }
  return { jobs, post }
}

test('la projection fige la version, isole les entrées et nettoie le Parquet après Python', async (t) => {
  let path = ''
  const { jobs, post } = await serve(t, async (key, read, target, signal) => {
    assert.equal(key, id)
    assert.deepEqual(read, {
      action: 'read',
      version: lake.version,
      sql: relation.source,
      alias: lake.alias,
    })
    assert.equal(signal.aborted, false)
    path = target.output.path
    assert.deepEqual(target, {
      output: { path, maxBytes: MiB },
      cpus: 1,
      memoryMiB: 512,
      timeoutMs: 10000,
    })
    await writeFile(path, parquet)
    return encode(receipt)
  })
  const response = await post(request)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), {
    value: 42,
    stdout: '',
    transfer: {
      name: relation.name,
      rows: receipt.rows,
      schema,
      bytes: parquet.length,
      lake: { tableId, version: lake.version },
    },
  })
  assert.equal(jobs.length, 1)
  assert.deepEqual(jobs[0].files, [{ name: relation.name, path }])
  assert.equal(jobs[0].output, undefined)
  assert.deepEqual(JSON.parse(jobs[0].stdin.toString()), {
    language: 'python',
    source: request.source,
    inputs: request.inputs,
    files: [relation.name],
  })
  await assert.rejects(lstat(path), { code: 'ENOENT' })
})

test('aucune association ambiguë de volume, version, paramètres SQL ou fichiers joints', async (t) => {
  let called = false
  const { post, jobs } = await serve(t, async () => {
    called = true
    return encode(receipt)
  })
  for (const patch of [
    { id: undefined },
    { id: randomUUID() },
    { id: 'invalid' },
    { version: undefined },
    { version: 0 },
    { version: 1.5 },
    { version: Number.MAX_SAFE_INTEGER + 1 },
    { tableId: 'a'.repeat(64) },
    { alias: undefined },
    { alias: 'a.b' },
    { volume: 'a' },
    { path: 'destination' },
    { binding: 'autre' },
  ])
    assert.equal(
      (await post({ ...request, relation: { ...relation, lake: { ...lake, ...patch } } })).status,
      400,
    )
  for (const patch of [
    { files: [{ name: 'source', size: 12 }] },
    { files: undefined },
    { parquet: { action: 'read', id } },
    { session: { action: 'open', id } },
    { inputs: { ventes: 1 } },
    { relation: { ...relation, inputs: { secret: 1 } } },
    { relation: { ...relation, source: '\0' } },
    { relation: { ...relation, source: 'x'.repeat(16385) } },
  ])
    assert.equal((await post({ ...request, ...patch })).status, 400)
  assert.equal(called, false)
  assert.equal(jobs.length, 0)
})

test('sans DuckLake, aucun repli sur le moteur SQL ordinaire', async (t) => {
  const { jobs, post } = await serve(t)
  const response = await post(request)
  assert.equal(response.status, 503)
  assert.match(await response.text(), /DuckLake/)
  assert.equal(jobs.length, 0)
})

test('un reçu incomplet ou inattendu bloque Python sans fuite de clé, de SQL ni de diagnostic', async (t) => {
  let path = ''
  let reply: unknown
  const { jobs, post } = await serve(t, async (_key, _read, target) => {
    path = target.output.path
    await writeFile(path, parquet)
    if (reply instanceof Error) throw reply
    return encode(reply)
  })
  for (reply of [
    { value: null, stdout: '' },
    { value: null, stdout: '', version: 2 },
    { ...receipt, version: undefined },
    { ...receipt, version: 1 },
    { ...receipt, id },
    { ...receipt, schema: undefined },
    { ...receipt, rows: -1 },
    { ...receipt, stdout: 'privé' },
    new Error('privé ' + id + ' ' + relation.source),
  ]) {
    const response = await post(request)
    assert.equal(response.status, 422)
    const text = await response.text()
    assert.ok(!text.includes(id) && !text.includes(relation.source) && !text.includes('privé'))
    await assert.rejects(lstat(path), { code: 'ENOENT' })
  }
  assert.equal(jobs.length, 0)
})

test('une suppression attend la fin de la lecture DuckLake même depuis un autre point d’entrée', async (t) => {
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const { post } = await serve(t, async (_key, _read, target) => {
    entered.resolve()
    await release.promise
    await writeFile(target.output.path, parquet)
    return encode(receipt)
  })
  const remove = () => post({ action: 'remove', id }, '/api/lake')
  const pending = post(request)
  try {
    await Promise.race([entered.promise, pending.then(() => assert.fail('Projection non lancée'))])
    assert.equal((await remove()).status, 429)
  } finally {
    release.resolve()
  }
  assert.equal((await pending).status, 200)
  assert.equal((await remove()).status, 200)
})
