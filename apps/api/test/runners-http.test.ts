import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { dirname } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from '../src/app'
import { isLoopbackPeer } from '../src/loopback'
import type { RunnerJob, RunnerPort } from '../src/runners/application/ports'
import { MiB, profiles } from '../src/runners/domain/profiles'

const image = 'sha256:' + 'b'.repeat(64)
const configuration = {
  id: 'local',
  label: 'Calcul local',
  images: { duckdb: image, javascript: image },
  cpus: 2,
  memoryMiB: 256,
  timeoutMs: 5000,
  maxFileMiB: 1,
}
const env = { TRAME_RUNNERS: JSON.stringify([configuration]) }
const [profile] = profiles(env)
const request = {
  profile: profile.id,
  version: profile.version,
  language: 'duckdb',
  source: 'SELECT 0',
  inputs: {},
  files: [],
}
const success = { value: 0, stdout: 'résultat' }
const json = (value: unknown) => Buffer.from(JSON.stringify(value))

// La longueur big-endian précède l’en-tête JSON en UTF-8, puis les fichiers dans l’ordre.
function frame(fields: Record<string, unknown> = {}, files: Buffer[] = []) {
  const metadata = json({ ...request, ...fields })
  const length = Buffer.alloc(4)
  length.writeUInt32BE(metadata.length)
  return Buffer.concat([length, metadata, ...files])
}

async function listen(
  t: TestContext,
  options: { env?: NodeJS.ProcessEnv; available?: boolean; execute?: RunnerPort['execute'] } = {},
) {
  const jobs: RunnerJob[] = []
  let checks = 0
  const runner: RunnerPort = {
    async ready() {
      checks++
      return options.available ?? true
    },
    async execute(job, signal) {
      jobs.push(job)
      return options.execute ? options.execute(job, signal) : json(success)
    },
  }
  const app = await createApp(options.env ?? env, fetch, undefined, { runner })
  t.after(() => app.close())
  await app.listen(0, options.env?.HOST ?? '127.0.0.1')
  const base = await app.getUrl()
  const url = base + '/api/runners'
  function post(
    body = frame(),
    overrides: Record<string, string | undefined> = {},
    signal?: AbortSignal,
  ) {
    const headers = new Headers({
      'content-type': 'application/octet-stream',
      origin: base,
      'sec-fetch-site': 'same-origin',
      'x-trame-run': '1',
    })
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) headers.delete(key)
      else headers.set(key, value)
    }
    return fetch(url + '/run', { method: 'POST', headers, body, signal })
  }
  return { base, post, jobs, checks: () => checks, catalog: () => fetch(url) }
}

const transferProfile = {
  ...configuration,
  images: { duckdb: image, python: 'sha256:' + 'c'.repeat(64) },
  materializeViews: true,
  csvFiles: true,
}
const transferEnv = { TRAME_RUNNERS: JSON.stringify([transferProfile]) }
const view = {
  name: 'ventes',
  source: 'SELECT nb FROM brut WHERE nb > (SELECT value FROM seuil)',
  inputs: { seuil: [{ value: 10 }] },
}
const calculation = {
  version: profiles(transferEnv)[0].version,
  language: 'python',
  source: 'ventes.sum("nb").fetchone()[0] * facteur',
  inputs: { facteur: 2 },
  relation: view,
}
const schema = { format: 'duckdb', columns: [{ name: 'nb', type: 'BIGINT' }] }
const receipt = { value: null, stdout: '', schema, rows: 27_000 }

test('le producteur et le consommateur ne voient que leurs propres entrées', async (t) => {
  const csv = Buffer.from('nb,secret\n21,masqué\n')
  const { post, jobs } = await listen(t, {
    env: transferEnv,
    async execute(job) {
      if (job.output) {
        assert.equal(job.output.maxBytes, MiB)
        assert.equal(job.image, image)
        assert.equal(job.files.length, 1)
        assert.deepEqual(await readFile(job.files[0].path), csv)
        assert.deepEqual(JSON.parse(job.stdin.toString()), {
          language: 'duckdb',
          source: view.source,
          inputs: view.inputs,
          files: ['brut'],
          fileFormats: { brut: 'csv' },
          exportRelation: true,
          tableMetadata: true,
        })
        await writeFile(job.output.path, 'PAR1testPAR1')
        return json({ value: null, stdout: '' })
      }
      assert.equal(job.image, transferProfile.images.python)
      assert.deepEqual(JSON.parse(job.stdin.toString()), {
        language: 'python',
        source: calculation.source,
        inputs: calculation.inputs,
        files: ['ventes'],
      })
      assert.deepEqual(job.files, [{ name: 'ventes', path: jobs[0].output!.path }])
      return json({ value: 42, stdout: '' })
    },
  })
  const response = await post(
    frame(
      {
        ...calculation,
        files: [{ name: 'brut', size: csv.length, format: 'csv' }],
      },
      [csv],
    ),
  )
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { value: 42, stdout: '' })
  assert.equal(jobs.length, 2)
  for (const job of jobs) await assert.rejects(lstat(job.files[0].path), { code: 'ENOENT' })
})

test('la réponse Python reçoit le schéma et le nombre de lignes SQL, avec la taille vérifiée sur disque', async (t) => {
  const parquet = Buffer.from('PAR1donnéesPAR1')
  let rows = receipt.rows
  let consumer: unknown = success
  const { post } = await listen(t, {
    env: transferEnv,
    async execute(job) {
      if (!job.output) return json(consumer)
      await writeFile(job.output.path, parquet)
      return json({ ...receipt, rows })
    },
  })
  for (rows of [27_000, 0]) {
    const response = await post(frame(calculation))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      ...success,
      transfer: { name: view.name, schema, rows, bytes: parquet.length },
    })
  }
  consumer = { error: 'Calcul impossible.' }
  assert.deepEqual(await (await post(frame(calculation))).json(), consumer)
  for (const patch of [
    { transfer: { name: 'autre', bytes: 42, rows: 3, schema } },
    { rows: 0 },
    { schema, value: [{ nb: 21 }] },
  ]) {
    consumer = { value: 42, stdout: 'privé', ...patch }
    const response = await post(frame(calculation))
    assert.equal(response.status, 502)
    assert.doesNotMatch(await response.text(), /privé|nb|BIGINT|autre/)
  }
})

test('un échec SQL ou un reçu inattendu empêche Python de lire le transfert', async (t) => {
  const replies = [
    { error: 'donnée privée' },
    { value: [{ nb: 21 }], stdout: '' },
    { value: null, stdout: 'privé' },
    { value: null, stdout: '', schema },
    { value: null, stdout: '', rows: 2 },
    { ...receipt, schema: { ...schema, format: 'arrow' } },
    { ...receipt, schema: { ...schema, extra: 'privé' } },
    { ...receipt, bytes: 12 },
    { ...receipt, name: 'autre' },
    { ...receipt, rows: -1 },
    { ...receipt, rows: 0.5 },
    { ...receipt, rows: Number.MAX_SAFE_INTEGER + 1 },
    { ...receipt, truncated: true },
  ]
  let i = 0
  const { post, jobs } = await listen(t, {
    env: transferEnv,
    async execute(job) {
      if (!job.output) return json(success)
      await writeFile(job.output.path, 'PAR1testPAR1')
      return json(replies[i])
    },
  })
  for (; i < replies.length; i++) {
    const response = await post(frame(calculation))
    assert.equal(response.status, 422)
    assert.doesNotMatch(await response.text(), /privé|nb|21|BIGINT|autre/)
    assert.equal(jobs.length, i + 1)
    await assert.rejects(lstat(jobs[i].output!.path), { code: 'ENOENT' })
  }
})

test('refuse les transferts non déclarés, les options incompatibles et les chemins clients', async (t) => {
  const { post, jobs } = await listen(t, { env: transferEnv })
  for (const patch of [
    { language: 'duckdb' },
    { inputs: { ventes: [] } },
    { output: {} },
    { tableMetadata: true },
    { transfer: { name: view.name, schema, rows: 9, bytes: 18 } },
    { relation: { ...view, schema } },
    { exportRelation: true },
    { allowPreview: true },
    { relation: { ...view, path: 'destination' } },
    { relation: { ...view, name: 'a/b' } },
    { relation: { ...view, inputs: [] } },
    { relation: { ...view, source: ' ' } },
    { session: { action: 'run' } },
    { pythonBindings: [] },
  ])
    assert.equal((await post(frame({ ...calculation, ...patch }))).status, 400)
  assert.equal(jobs.length, 0)
  const old = await listen(t)
  assert.equal((await old.post(frame({ ...calculation, version: profile.version }))).status, 400)
  assert.equal(old.jobs.length, 0)
  for (const patch of [
    { images: { python: image } },
    { images: { duckdb: image } },
    { maxFileMiB: 0 },
    { materializeViews: false },
  ])
    assert.throws(() => profiles({ TRAME_RUNNERS: JSON.stringify([{ ...transferProfile, ...patch }]) }))
})

test('les runners exigent une écoute locale et un pair local, y compris en IPv4 mappée', () => {
  for (const HOST of ['127.0.0.1', '::1']) {
    assert.deepEqual(profiles({ ...env, HOST }), [profile])
    assert.equal(isLoopbackPeer(HOST), true)
  }
  for (const HOST of ['0.0.0.0', '::', 'localhost', '192.0.2.1', '::ffff:127.0.0.1']) {
    assert.throws(() => profiles({ ...env, HOST }), /HOST/)
  }
  assert.equal(isLoopbackPeer('::ffff:127.0.0.1'), true)
  for (const ip of [
    undefined,
    'localhost',
    '127.0.0.2',
    '::ffff:192.0.2.1',
    '192.0.2.1',
    '2001:db8::1',
  ]) {
    assert.equal(isLoopbackPeer(ip), false)
  }
})

test('sur ::1 le calcul exige encore une origine identique, y compris le nom et le port', async (t) => {
  if (
    !Object.values(networkInterfaces())
      .flat()
      .some((i) => i?.address === '::1')
  ) {
    return t.skip('Boucle locale IPv6 indisponible')
  }
  const api = await listen(t, { env: { ...env, HOST: '::1', NODE_ENV: 'production' } })
  assert.match(api.base, /^http:\/\/\[::1\]:\d+$/)
  for (const origin of [api.base.replace('[::1]', 'localhost'), 'http://[::1]:5173']) {
    assert.equal((await api.post(frame(), { origin })).status, 403)
  }
  assert.equal(api.jobs.length, 0)
  assert.equal((await api.post()).status, 200)
  assert.equal(api.jobs.length, 1)
})

test('sans profil, le catalogue et les requêtes ne contactent pas le moteur', async (t) => {
  const api = await listen(t, { env: {} })
  const catalog = await api.catalog()
  assert.equal(catalog.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await catalog.json(), { enabled: false, available: false, profiles: [] })
  assert.equal((await api.post()).status, 503)
  assert.equal(api.checks(), 0)
  assert.equal(api.jobs.length, 0)
})

test('le catalogue public ne divulgue pas les images et signale un moteur indisponible', async (t) => {
  const api = await listen(t, { available: false })
  const { images, ...settings } = configuration
  assert.deepEqual(await (await api.catalog()).json(), {
    enabled: true,
    available: false,
    profiles: [{ ...settings, version: profile.version, languages: Object.keys(images) }],
  })
  assert.equal((await api.post()).status, 503)
  assert.equal(api.jobs.length, 0)
})

test('exécuter exige la même origine, une intention explicite et un flux binaire brut', async (t) => {
  const api = await listen(t)
  for (const origin of [undefined, 'null', 'https://example.org', 'http://localhost:5173']) {
    assert.equal((await api.post(frame(), { origin })).status, 403)
  }
  for (const intent of [undefined, '0', 'true']) {
    assert.equal((await api.post(frame(), { 'x-trame-run': intent })).status, 403)
  }
  assert.equal((await api.post(frame(), { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await api.post(frame(), { 'content-type': 'application/json' })).status, 415)
  assert.equal((await api.post(frame(), { 'content-encoding': 'gzip' })).status, 415)
  assert.equal(api.checks(), 0)
  assert.equal(api.jobs.length, 0)
})

test('un profil obsolète, une trame incohérente ou un champ en trop bloquent tout calcul', async (t) => {
  const api = await listen(t)
  for (const fields of [{ profile: 'absent' }, { version: 'ancienne' }, { language: 'python' }]) {
    assert.equal((await api.post(frame(fields))).status, 409)
  }
  const bytes = Buffer.from('PAR1prixPAR1')
  const file = { name: 'ventes', size: bytes.length }
  for (const body of [
    frame({ image }),
    frame({ tableMetadata: true }),
    frame({ allowPreview: false }),
    frame({ allowPreview: 'true' }),
    frame({ allowPreview: true, language: 'javascript' }),
    frame({ source: 'texte privé', args: [] }),
    frame({ language: 'inconnu' }),
    frame({ files: [{ ...file, path: 'chemin privé' }] }, [bytes]),
    frame({ files: [file, file] }, [bytes, bytes]),
    frame({ inputs: { ventes: [] }, files: [file] }, [bytes]),
    frame({ language: 'javascript', files: [file] }, [bytes]),
    frame({ files: [file] }),
    frame({}, [Buffer.from('octets en trop')]),
    Buffer.from([0, 0, 0, 1, 255]),
  ]) {
    const res = await api.post(body)
    assert.equal(res.status, 400)
    assert.doesNotMatch(await res.text(), /privé|sha256/)
  }
  assert.equal(api.checks(), 0)
  assert.equal(api.jobs.length, 0)
})

test('les plafonds du code, des entrées et des fichiers sont appliqués avant le calcul', async (t) => {
  const api = await listen(t)
  for (const body of [
    frame({ source: 'é'.repeat(MiB + 1) }),
    frame({ inputs: { texte: 'x'.repeat(8 * MiB) } }),
    frame({ files: Array.from({ length: 9 }, (_, i) => ({ name: 'table_' + i, size: 12 })) }),
    frame({
      files: [
        { name: 'ventes', size: MiB },
        { name: 'prix', size: 12 },
      ],
    }),
  ])
    assert.equal((await api.post(body)).status, 413)
  assert.equal(api.checks(), 0)
  assert.equal(api.jobs.length, 0)
})

test('transmet au moteur le contrat de cellule, sans les détails du profil dans stdin', async (t) => {
  const api = await listen(t)
  const res = await api.post(frame({ language: 'javascript', source: 'total', inputs: { total: 0 } }))
  assert.equal(res.status, 200)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await res.json(), success)
  assert.deepEqual(api.jobs, [
    {
      image,
      cpus: 2,
      memoryMiB: 256,
      timeoutMs: 5000,
      files: [],
      stdin: json({ language: 'javascript', source: 'total', inputs: { total: 0 }, files: [] }),
    },
  ])
})

test('DuckDB ne renvoie un aperçu que sur demande et distingue un tableau complet', async (t) => {
  const preview = { value: [{ i: 1 }], stdout: '', truncated: true }
  const complete = { value: [{ i: 1 }], stdout: '' }
  const body = frame({ allowPreview: true })
  let output: unknown = preview
  const api = await listen(t, { execute: async () => json(output) })
  assert.equal((await api.post()).status, 502)
  assert.deepEqual(await (await api.post(body)).json(), preview)
  assert.equal(JSON.parse(api.jobs[1].stdin.toString()).allowPreview, true)
  assert.equal(JSON.parse(api.jobs[1].stdin.toString()).tableMetadata, true)
  output = complete
  assert.deepEqual(await (await api.post(body)).json(), complete)
  for (output of [
    { ...preview, truncated: false },
    { ...preview, calls: [] },
    { ...preview, value: [] },
    { ...preview, value: [1] },
    { ...preview, value: Array(51).fill({}) },
    { ...complete, value: Array(10_001).fill({}) },
  ]) {
    assert.equal((await api.post(body)).status, 502)
  }
})

test('seul DuckDB peut joindre le schéma correspondant au tableau ou à son aperçu', async (t) => {
  const table = { value: [{ nb: 21 }, { nb: null }], stdout: '', schema }
  let output: unknown = table
  const { post } = await listen(t, { execute: async () => json(output) })
  assert.deepEqual(await (await post()).json(), table)
  assert.equal((await post(frame({ language: 'javascript' }))).status, 502)
  output = { ...table, value: [] }
  assert.deepEqual(await (await post()).json(), output)
  output = { ...table, truncated: true }
  assert.equal((await post()).status, 502)
  assert.deepEqual(await (await post(frame({ allowPreview: true }))).json(), output)
  output = { ...table, value: [{ nb: 21, extra: 7 }], schema: { ...schema, truncated: true } }
  assert.deepEqual(await (await post()).json(), output)
  for (output of [
    { ...table, value: [{ nb: 21 }, { autre: 1 }] },
    { ...table, value: [{ nb: 21, extra: 'privé' }] },
    { ...table, schema: { ...schema, format: 'json' } },
    { ...table, schema: { ...schema, columns: [] } },
    { ...table, rows: 2 },
    { ...table, calls: [] },
    { ...table, value: 21 },
  ]) {
    const response = await post()
    assert.equal(response.status, 502)
    assert.doesNotMatch(await response.text(), /privé|autre|nb|BIGINT/)
  }
})

test('Rust reçoit les données nommées uniquement avec une image configurée dans le profil', async (t) => {
  const rust = 'sha256:' + 'c'.repeat(64)
  const env = {
    TRAME_RUNNERS: JSON.stringify([{ ...configuration, images: { ...configuration.images, rust } }]),
  }
  const [enabled] = profiles(env)
  const job = {
    language: 'rust',
    source: 'inputs["seuil"].as_u64().unwrap() * 2',
    inputs: { seuil: 21 },
    files: [],
  }
  const absent = await listen(t)
  assert.equal((await absent.post(frame(job))).status, 409)
  assert.equal(absent.jobs.length, 0)

  const api = await listen(t, { env })
  const request = { ...job, version: enabled.version }
  assert.equal((await api.post(frame({ ...request, interactive: true }))).status, 400)
  assert.equal((await api.post(frame({ ...request, bindings: [] }))).status, 400)
  const file = Buffer.from('PAR1prixPAR1')
  assert.equal(
    (await api.post(frame({ ...request, files: [{ name: 'prix', size: file.length }] }, [file]))).status,
    400,
  )
  assert.equal((await api.post(frame(request))).status, 200)
  assert.equal(api.jobs.length, 1)
  assert.equal(api.jobs[0].image, rust)
  assert.deepEqual(api.jobs[0].stdin, json(job))
})

test('distingue une erreur de cellule des sorties invalides sans en recopier le contenu', async (t) => {
  const problem = { error: 'Colonne manquante.' }
  const invalid = [
    Buffer.from('sortie privée'),
    json({ ...success, extra: 'privé' }),
    json({ ...success, error: 'privé' }),
    json({ value: 'privé' }),
    json({ value: null, stdout: 'é'.repeat(32769) }),
    json({ value: 'é'.repeat(MiB), stdout: '' }),
  ]
  let output = json(problem)
  const api = await listen(t, { execute: async () => output })
  const cellError = await api.post()
  assert.equal(cellError.status, 200)
  assert.deepEqual(await cellError.json(), problem)
  for (output of invalid) {
    const res = await api.post()
    assert.equal(res.status, 502)
    assert.doesNotMatch(await res.text(), /privé|é{4}/)
  }
})

test('les fichiers Parquet privés sont supprimés après un succès et une erreur du moteur', async (t) => {
  if (!process.getuid?.()) return t.skip('Le stockage local exige un utilisateur non root.')
  const parts = [
    Buffer.concat([Buffer.from('PAR1'), Buffer.alloc(96000, 1), Buffer.from('PAR1')]),
    Buffer.from('PAR1prixPAR1'),
  ]
  const files = parts.map((part, i) => ({ name: i ? 'prix' : 'ventes', size: part.length }))
  const source = 'SELECT * FROM ventes'
  const body = frame({ source, files }, parts)
  const observed: { name: string; data: Buffer; mode: number; directoryMode: number }[] = []
  let fail = false
  const api = await listen(t, {
    execute: async (job) => {
      for (const { path, name } of job.files) {
        observed.push({
          name,
          data: await readFile(path),
          mode: (await lstat(path)).mode & 0o777,
          directoryMode: (await lstat(dirname(path))).mode & 0o777,
        })
      }
      if (fail) throw new Error('détail privé ' + job.files[0].path)
      return json(success)
    },
  })
  for (fail of [false, true]) {
    const res = await api.post(body)
    assert.equal(res.status, fail ? 502 : 200)
    if (fail) assert.doesNotMatch(await res.text(), /privé|parquet|trame-run-/i)
    else assert.deepEqual(await res.json(), success)
    assert.deepEqual(
      observed.splice(0),
      files.map(({ name }, i) => ({ name, data: parts[i], mode: 0o600, directoryMode: 0o700 })),
    )
    const job = api.jobs.at(-1)!
    assert.deepEqual(JSON.parse(job.stdin.toString()), {
      language: 'duckdb',
      source,
      tableMetadata: true,
      inputs: {},
      files: ['ventes', 'prix'],
    })
    for (const { path } of job.files) {
      await assert.rejects(lstat(path), { code: 'ENOENT' })
      await assert.rejects(lstat(dirname(path)), { code: 'ENOENT' })
    }
  }
  const damaged = frame({ files }, [parts[0], Buffer.from('PAR1prixXXXX')])
  assert.equal((await api.post(damaged)).status, 400)
  assert.equal(api.jobs.length, 2)
})

test('un profil doit proposer DuckDB et annoncer explicitement la prise en charge CSV et TSV', async (t) => {
  for (const override of [
    { csvFiles: false },
    { csvFiles: 'true' },
    { csvFiles: true, images: { python: image } },
  ]) {
    assert.throws(
      () => profiles({ TRAME_RUNNERS: JSON.stringify([{ ...configuration, ...override }]) }),
      /TRAME_RUNNERS/,
    )
  }
  const api = await listen(t)
  const csv = Buffer.from('ville;prix\nNice;12\n')
  const file = { name: 'ventes', size: csv.length }
  assert.equal((await api.post(frame({ files: [{ ...file, format: 'csv' }] }, [csv]))).status, 400)
  assert.equal(api.checks(), 0)
  assert.equal(api.jobs.length, 0)
})

test('les formats texte sont explicites, les alias sont séparés des chemins et tout est nettoyé', async (t) => {
  const env = { TRAME_RUNNERS: JSON.stringify([{ ...configuration, csvFiles: true }]) }
  const { version } = profiles(env)[0]
  assert.notEqual(version, profile.version)
  const api = await listen(t, { env })
  assert.equal((await (await api.catalog()).json()).profiles[0].csvFiles, true)
  const parts = [
    Buffer.from('ville;prix\nNice;12\n'),
    Buffer.from('x\ty\n1\t2\n'),
    Buffer.from('PAR1prixPAR1'),
  ]
  const files = [
    { name: 'ventes', size: parts[0].length, format: 'csv' },
    { name: 'taxes', size: parts[1].length, format: 'tsv' },
    { name: 'villes', size: parts[2].length },
  ]
  for (const format of [undefined, 'parquet', '../csv', 'json', true, null]) {
    const bad = frame({ version, files: [{ ...files[0], format }] }, [parts[0]])
    assert.equal((await api.post(bad)).status, 400)
  }
  for (const file of [
    { ...files[0], path: 'nom.csv' },
    { ...files[0], name: 'nom.csv' },
    { ...files[0], size: 0 },
  ]) {
    assert.equal(
      (await api.post(frame({ version, files: [file] }, file.size ? [parts[0]] : []))).status,
      400,
    )
  }
  assert.equal((await api.post(frame({ version, files: [{ ...files[0], size: MiB + 1 }] }))).status, 413)
  assert.equal((await api.post(frame({ version, files }, parts))).status, 200)
  assert.equal(api.jobs.length, 1)
  const [job] = api.jobs
  assert.deepEqual(JSON.parse(job.stdin.toString()), {
    language: 'duckdb',
    source: request.source,
    tableMetadata: true,
    inputs: {},
    files: ['ventes', 'taxes', 'villes'],
    fileFormats: { ventes: 'csv', taxes: 'tsv' },
  })
  for (const [i, file] of job.files.entries()) {
    assert.ok(file.path.endsWith('/' + i + '.' + (files[i].format ?? 'parquet')))
    await assert.rejects(lstat(file.path), { code: 'ENOENT' })
  }
})

test('un diagnostic de lecture CSV restitue le numéro de ligne sans ses données', async (t) => {
  const env = { TRAME_RUNNERS: JSON.stringify([{ ...configuration, csvFiles: true }]) }
  const { version } = profiles(env)[0]
  let error = ''
  const api = await listen(t, { env, execute: async () => json({ error }) })
  const part = Buffer.from('prix\n12\n')
  const files = [{ name: 'ventes', size: part.length, format: 'csv' }]
  const run = async () => (await api.post(frame({ version, files }, [part]))).json()
  error = 'ConversionException : CSV Error on Line: 3\nOriginal Line: champ privé'
  assert.match((await run()).error, /ligne 3\./)
  for (error of [
    error,
    'Error when sniffing file /inputs/ventes.csv : privé',
    'Invalid unicode privé',
    'Could not convert privé',
  ]) {
    assert.doesNotMatch((await run()).error, /privé|Original Line|\/inputs\//)
  }
  error = 'Binder Error: unknown column total'
  assert.deepEqual(await run(), { error })
})

test('un second calcul est refusé tant que le premier est actif puis accepté après annulation', async (t) => {
  let running: AbortSignal | undefined
  const api = await listen(t, {
    execute: async (_job, signal) => {
      if (!running) {
        running = signal
        await once(signal, 'abort')
      }
      return json(success)
    },
  })
  const client = new AbortController()
  const first = api.post(frame(), {}, client.signal)
  try {
    await t.waitFor(() => assert.ok(running))
    assert.equal((await api.post()).status, 429)
    assert.equal(api.jobs.length, 1)
  } finally {
    client.abort()
    await assert.rejects(first, { name: 'AbortError' })
  }
  await t.waitFor(() => assert.ok(running?.aborted), { timeout: 2000 })
  assert.equal((await api.post()).status, 200)
  assert.equal(api.jobs.length, 2)
})

test('au délai du profil le moteur reçoit une annulation et sa sortie tardive est ignorée', async (t) => {
  const limited = { TRAME_RUNNERS: JSON.stringify([{ ...configuration, timeoutMs: 1000 }]) }
  const [{ version }] = profiles(limited)
  let interrupted = false
  const api = await listen(t, {
    env: limited,
    execute: async (_job, signal) => {
      await once(signal, 'abort')
      interrupted = true
      return json({ value: 'résultat tardif', stdout: '' })
    },
  })
  const res = await api.post(frame({ version }), {}, AbortSignal.timeout(5000))
  assert.equal(interrupted, true)
  assert.equal(res.status, 504)
  assert.doesNotMatch(await res.text(), /tardif/)
})

test('réutiliser une compilation Rust uniquement pour son code et son profil, indépendamment des entrées', async (t) => {
  const wasm = 'AGFzbQEAAAA='
  const env = {
    TRAME_RUNNERS: JSON.stringify([
      { ...configuration, images: { rust: image } },
      { ...configuration, id: 'autre', images: { rust: image } },
    ]),
  }
  const [first, other] = profiles(env)
  const api = await listen(t, {
    env,
    execute: async (job) => {
      const data = JSON.parse(job.stdin.toString())
      return json({ ...success, ...(!data.wasm && { wasm }) })
    },
  })
  const fields = {
    version: first.version,
    language: 'rust',
    source: 'inputs["seuil"].clone()',
    inputs: { seuil: 6 },
  }
  const response = await api.post(frame(fields))
  assert.equal(response.status, 200)
  const { ticket } = await response.json()
  assert.ok(ticket)
  const invoke = async (patch: Record<string, unknown>) => {
    const result = await api.post(frame({ ...fields, ticket, ...patch }))
    assert.equal(result.status, 200)
    return JSON.parse(api.jobs.at(-1)!.stdin.toString())
  }
  assert.deepEqual(await invoke({ inputs: { seuil: 18 } }), {
    language: 'rust',
    source: fields.source,
    inputs: { seuil: 18 },
    files: [],
    wasm,
  })
  assert.equal((await invoke({ source: '42' })).wasm, undefined)
  assert.equal((await invoke({ profile: other.id, version: other.version })).wasm, undefined)
  assert.equal((await invoke({ ticket: ticket.slice(0, -2) + 'xx' })).wasm, undefined)
  assert.equal((await api.post(frame({ ...fields, wasm }))).status, 400)
  assert.equal((await api.post(frame({ ...fields, ticket: 42 }))).status, 400)
})

test('expose les fonctions Python du profil et ne transmet au calcul TypeScript que les liaisons demandées', async (t) => {
  const images = { python: image, typescript: image }
  const env = {
    TRAME_RUNNERS: JSON.stringify([{ ...configuration, images, pythonFunctions: true }]),
  }
  const fn = { name: 'total', signature: 'total(prix, quantite=1)', documentation: 'Montant' }
  const api = await listen(t, {
    env,
    execute: async ({ stdin }) => {
      const { pythonFunctions } = JSON.parse(stdin.toString())
      return json(
        pythonFunctions
          ? {
              value: null,
              stdout: '',
              functions: [fn, { ...fn, name: 'parseInt', signature: 'parseInt(x)' }],
            }
          : { value: 600, stdout: '' },
      )
    },
  })
  const [capability] = (await (await api.catalog()).json()).profiles
  assert.equal(capability.pythonFunctions, true)
  const { version } = capability
  const source = 'def total(prix, quantite=1): return prix * quantite'
  const python = await api.post(frame({ version, language: 'python', source }))
  assert.deepEqual(await python.json(), { value: null, stdout: '', functions: [fn] })
  const pythonBindings = [{ source, names: { montant: 'total' } }]
  const script = { language: 'typescript', source: 'montant(150, 4)', pythonBindings }
  const ts = await api.post(frame({ version, ...script }))
  assert.deepEqual(await ts.json(), { value: 600, stdout: '' })
  assert.deepEqual(JSON.parse(api.jobs[1].stdin.toString()), { ...script, inputs: {}, files: [] })
  assert.equal((await api.post(frame({ version, ...script, inputs: { montant: 1 } }))).status, 400)
  assert.equal(api.jobs.length, 2)
})

test('restreint les exports Rust au profil de compilation et aux fonctions liées', async (t) => {
  const wasm = 'AGFzbQEAAAA='
  const functions = ['risque', 'somme'].map((name) => ({
    name,
    signature: name + '(x: &[f64]) -> f64',
    documentation: 'calcul',
    params: ['&[f64]'],
    returns: 'f64',
  }))
  const enabled = {
    ...configuration,
    rustFunctions: true,
    images: { rust: image, typescript: image, javascript: image },
  }
  const env = { TRAME_RUNNERS: JSON.stringify([enabled, { ...enabled, id: 'autre' }]) }
  const [first, other] = profiles(env)
  const api = await listen(t, {
    env,
    execute: async ({ stdin }) => {
      const job = JSON.parse(stdin.toString())
      if (job.language !== 'rust' || job.wasm) return json(success)
      return json({ ...success, wasm, functions })
    },
  })
  const fields = {
    version: first.version,
    language: 'rust',
    source: 'pub fn somme(x: &[f64]) -> f64 { x.iter().sum() }',
  }
  const response = await (await api.post(frame(fields))).json()
  assert.deepEqual(response.functions, functions)
  const ticket = response.ticket
  assert.ok(ticket)
  const cached = await (await api.post(frame({ ...fields, ticket }))).json()
  assert.deepEqual(cached, { ...success, functions })
  const link = { namespace: 'finance', names: ['risque'], ticket }
  const call = {
    ...fields,
    language: 'typescript',
    source: 'finance.risque([3,4])',
    rustModules: [link],
  }
  for (const language of ['typescript', 'javascript']) {
    assert.equal((await api.post(frame({ ...call, language }))).status, 200)
    assert.deepEqual(JSON.parse(api.jobs.at(-1)!.stdin.toString()).rustModules, [
      {
        namespace: 'finance',
        wasm,
        functions: [{ name: 'risque', params: ['&[f64]'], returns: 'f64' }],
      },
    ])
  }
  const before = api.jobs.length
  for (const patch of [
    { language: 'rust' },
    { inputs: { finance: 0 } },
    { rustModules: [link, link] },
    { rustModules: [{ ...link, namespace: 'console' }] },
    { rustModules: [{ ...link, wasm }] },
    { rustModules: [{ ...link, names: ['inconnue'] }] },
    { rustModules: [{ ...link, names: ['risque', 'risque'] }] },
    { rustModules: [{ ...link, names: ['then'] }] },
    { rustModules: [{ ...link, ticket: undefined }] },
  ])
    assert.equal((await api.post(frame({ ...call, ...patch }))).status, 400)
  for (const patch of [
    { profile: other.id, version: other.version },
    { rustModules: [{ ...link, ticket: ticket.slice(0, -2) + 'xx' }] },
  ])
    assert.equal((await api.post(frame({ ...call, ...patch }))).status, 412)
  assert.equal(api.jobs.length, before)
})

test('refuse les descriptions de fonctions sans module Rust exportable ou de type inconnu', async (t) => {
  const env = { TRAME_RUNNERS: JSON.stringify([{ ...configuration, images: { rust: image } }]) }
  const [first] = profiles(env)
  let response = {}
  const api = await listen(t, { env, execute: async () => json({ ...success, ...response }) })
  const fn = {
    name: 'somme',
    signature: 'somme() -> i32',
    documentation: '',
    params: [],
    returns: 'i32',
  }
  for (const payload of [
    { functions: [fn] },
    { wasm: 'AGFzbQEAAAA=', functions: [{ ...fn, returns: 'Vec<f64>' }] },
  ]) {
    response = payload
    assert.equal(
      (await api.post(frame({ version: first.version, language: 'rust', source: '1' }))).status,
      502,
    )
  }
})
