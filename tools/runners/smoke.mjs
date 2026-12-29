import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'
import { sample } from './sample.mjs'
import { verifyCsv } from './verify-csv.mjs'
import { verifyLivePython } from './verify-live-python.mjs'
import { verifyKernels } from './verify-kernels.mjs'
import { verifyRustFunctions } from './verify-rust-functions.mjs'
import { verifyPythonFunctions } from './verify-python-functions.mjs'

const { values } = parseArgs({ options: { large: { type: 'boolean' }, full: { type: 'boolean' } } })
const require = createRequire(import.meta.url)
const { createApp } = require('../../dist/apps/api/app.js')
const { profiles } = require('../../dist/apps/api/runners/domain/profiles.js')
const config = readFileSync(new URL('../../.runners.generated.local', import.meta.url), 'utf8')
const [profile] = profiles({ TRAME_RUNNERS: config })
const env = {
  HOST: '127.0.0.1',
  TRAME_RUNNERS: JSON.stringify([
    ...JSON.parse(config),
    {
      id: 'court',
      label: 'Court',
      images: { python: profile.images.python },
      timeoutMs: 2000,
    },
  ]),
}
const { count, bytes } = sample(profile.images.python, values.large)
console.log('Échantillon Parquet généré (' + bytes.length + ' octets).')
const app = await createApp(env)
try {
  await app.listen(0, '127.0.0.1')
  const origin = 'http://127.0.0.1:' + app.getHttpServer().address().port
  const url = origin + '/api/runners'
  const catalog = await (await fetch(url)).json()
  assert.ok(catalog.available, 'Démarrez Podman rootless.')
  const jupyter = catalog.profiles.find((p) => p.id === 'jupyter')
  if (values.full) {
    // En CI, un profil manquant doit échouer avant les tests conditionnels.
    assert.ok(profile.images.rust && profile.rustFunctions, 'Profil Analyse sans fonctions Rust.')
    assert.ok(profile.csvFiles && profile.pythonFunctions, 'Profil Analyse incomplet.')
    assert.ok(jupyter?.pythonSessionFunctions && jupyter.reuseParquet, 'Profil Jupyter incomplet.')
    assert.ok(jupyter.capabilities?.r?.interactive, 'Kernel R indisponible.')
  }
  async function run(language, source, inputs = {}, options = {}) {
    const { id, version } = options.short
      ? catalog.profiles.at(-1)
      : (options.profile ?? catalog.profiles[0])
    const files =
      options.files ?? (options.parquet ? [{ name: 'essai', size: options.parquet.length }] : [])
    const meta = Buffer.from(
      JSON.stringify({
        profile: id,
        version,
        language,
        source,
        inputs,
        files,
        ticket: options.ticket,
        rustModules: options.rustModules,
        pythonBindings: options.pythonBindings,
        publication: options.publication,
        pythonSession: options.pythonSession,
        session: options.session,
        parquet: options.group,
        allowPreview: options.allowPreview,
      }),
    )
    const length = Buffer.alloc(4)
    length.writeUInt32BE(meta.length)
    const response = await fetch(url + '/run', {
      method: 'POST',
      redirect: 'error',
      headers: { origin, 'x-trame-run': '1', 'content-type': 'application/octet-stream' },
      body: new Blob([length, meta, options.payload ?? options.parquet ?? '']),
      signal: options.signal ?? AbortSignal.timeout(60000),
    })
    const data = await response.json()
    if (response.status === 429 && options.waitUntil > performance.now()) {
      await delay(100)
      return run(language, source, inputs, options)
    }
    assert.equal(response.status, options.status ?? 200, data.message)
    if (options.status) return
    if (options.error) {
      assert.match(data.error, options.error)
      return
    }
    assert.equal(data.error, undefined)
    return options.details ? data : data.value
  }
  for (const available of catalog.profiles.filter((p) => p.pythonSessionFunctions))
    await verifyLivePython(run, available)
  const limits = await run(
    'python',
    `import os
def control(name):
    with open('/sys/fs/cgroup/'+name) as stream:
        return stream.read().strip()
status=dict(line.strip().split(':',1) for line in open('/proc/self/status'))
[os.getuid(), int(status['Seccomp']), int(status['CapEff'],16), int(status['NoNewPrivs']),
 os.listdir('/sys/class/net'), control('memory.max'), control('cpu.max'), control('pids.max'),
 bool(os.statvfs('/').f_flag & os.ST_RDONLY)]`,
  )
  assert.deepEqual(limits, [
    10001,
    2,
    0,
    1,
    ['lo'],
    String(profile.memoryMiB * 1024 ** 2),
    '100000 100000',
    '64',
    true,
  ])
  console.log('Contrôles du processus et des limites vérifiés.')
  for (const language of ['sql', 'duckdb']) {
    assert.deepEqual(await run(language, 'SELECT 1 AS resultat;'), [{ resultat: 1 }])
  }
  const lignes = await run('python', 'import pandas as pd\npd.DataFrame({"n":[10,11]})')
  const total = await run('sql', 'SELECT sum(n) AS n FROM lignes', { lignes })
  const double = await run('javascript', 'total[0].n * 2', { total })
  assert.equal(await run('typescript', 'const n: number = double; n', { double }), 42)
  for (const available of catalog.profiles.filter((p) => p.pythonFunctions))
    await verifyPythonFunctions(run, available)
  if (profile.images.rust) {
    // Une cellule peut simplement écrire dans la console sans produire de valeur.
    const hello = await run(
      'rust',
      'fn main() { println!("Hello World!"); }\nmain()',
      {},
      { details: true },
    )
    assert.equal(hello.stdout, 'Hello World!\n')
    assert.equal(hello.value, null)
    const source = `let total: u64 = inputs["lignes"].as_array().unwrap().iter()
    .map(|r| r["n"].as_u64().unwrap()).sum();
println!("{} lignes", inputs["lignes"].as_array().unwrap().len());
json!({"total":total})`
    const first = await run('rust', source, { lignes }, { details: true })
    assert.deepEqual(first.value, { total: 21 })
    assert.equal(first.stdout, '2 lignes\n')
    assert.ok(first.ticket)
    const second = await run(
      'rust',
      source,
      { lignes: [{ n: 2 }, { n: 3 }] },
      { details: true, ticket: first.ticket },
    )
    assert.deepEqual(second, { value: { total: 5 }, stdout: '2 lignes\n' })
    const ts = await run('typescript', 'const n: number = calcul.total; n * 2', { calcul: first.value })
    assert.equal(ts, 42)
    await run('rust', 'let x = ;', {}, { error: /ligne 1/ })
    await run('rust', '1u64 << 60', {}, { error: /entiers/ })
    console.log(
      'Python, Rust et TypeScript vérifiés avec recompilation évitée après modification des entrées.',
    )
    if (profile.rustFunctions) await verifyRustFunctions(run, profile)
  }
  await run('python', 'print("a"*65537)', {}, { error: /64 Kio/ })
  await run(
    'duckdb',
    "SELECT * FROM read_csv('/etc/hosts')",
    {},
    { error: /access|disabled|permission/i },
  )
  console.log(
    'Échanges Python, SQLite, JavaScript et TypeScript vérifiés. Affichage excessif et lecture externe refusés.',
  )
  const sleep = 'import time\ntime.sleep(12)'
  await run('python', sleep, {}, { short: true, status: 504 })
  const abort = new AbortController()
  const pending = run('python', sleep, {}, { signal: abort.signal })
  await delay(1100)
  abort.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  // La suppression du conteneur après une interruption peut prendre plusieurs secondes.
  assert.equal(await run('python', '2+2', {}, { waitUntil: performance.now() + 7000 }), 4)
  console.log('Délai, annulation HTTP et reprise vérifiés.')
  const start = performance.now()
  const output = await run(
    'duckdb',
    'SELECT count(*) AS lignes, sum(ligne) AS somme, sum(length(contenu)) AS octets FROM essai',
    {},
    { parquet: bytes },
  )
  assert.deepEqual(output, [{ lignes: count, somme: (count * (count - 1)) / 2, octets: count * 1024 }])
  console.log(
    JSON.stringify({
      parquetBytes: bytes.length,
      ...output[0],
      seconds: +((performance.now() - start) / 1000).toFixed(3),
    }),
  )
  for (const available of catalog.profiles.filter((p) => p.csvFiles)) await verifyCsv(run, available)
  if (jupyter) await verifyKernels(run, jupyter, bytes, count)
} finally {
  await app.close()
}
