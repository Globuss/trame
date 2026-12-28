// Fichier synthétique réservé aux tests de charge. Une colonne INT64 obligatoire, une page PLAIN par groupe.
// On réemploie le tampon de valeurs, mais chaque groupe a sa propre entrée dans le pied
// Parquet. Pas de trou, de compression, de statistiques ou de fichier source sur disque.
// https://github.com/apache/parquet-format/blob/master/src/main/thrift/parquet.thrift
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { randomUUID } from 'node:crypto'

const require = createRequire(import.meta.url)
const { createApp } = require('../../dist/apps/api/app.js')
const { values } = parseArgs({
  options: { groups: { type: 'string', default: '4' }, jupyter: { type: 'boolean' } },
})
const groups = Number(values.groups)
assert.ok(Number.isInteger(groups) && groups >= 1 && groups <= 4096, 'De 1 à 4096 groupes de 8 Mo.')
const rows = 1_000_000
const data = Buffer.alloc(rows * 8)
for (let i = 0; i < rows; i++) data.writeUInt32LE(i, i * 8)

// Entiers positifs du protocole compact Thrift, sans troncature à 32 bits.
function unsigned(n) {
  const bytes = []
  while (n >= 128) {
    bytes.push(128 + (n % 128))
    n = Math.floor(n / 128)
  }
  return [...bytes, n]
}
const integer = (n) => unsigned(n * 2)
const str = (s) => [...unsigned(s.length), ...Buffer.from(s)]
const i32 = (n) => [0x15, ...integer(n)]
const i64 = (n) => [0x16, ...integer(n)]
const magic = Buffer.from('PAR1')
const page = Buffer.from([
  ...i32(0),
  ...i32(data.length),
  ...i32(data.length),
  0x2c,
  ...i32(rows),
  ...i32(0),
  ...i32(3),
  ...i32(3),
  0,
  0,
])
const groupBytes = data.length + page.length

function footer() {
  const schema = [
    0x19,
    0x2c,
    0x48,
    ...str('essai'),
    ...i32(1),
    0,
    ...i32(2),
    0x25,
    0,
    0x18,
    ...str('prix'),
    0,
  ]
  const fields = [...i32(1), ...schema, ...i64(groups * rows), 0x19]
  fields.push(...(groups < 15 ? [groups * 16 + 12] : [0xfc, ...unsigned(groups)]))
  for (let i = 0; i < groups; i++) {
    const offset = magic.length + groupBytes * i
    const column = [
      ...i32(2),
      0x19,
      0x15,
      0,
      0x19,
      0x18,
      ...str('prix'),
      ...i32(0),
      ...i64(rows),
      ...i64(groupBytes),
      ...i64(groupBytes),
      0x26,
      ...integer(offset),
      0,
    ]
    const chunks = [0x19, 0x1c, 0x26, 0, 0x1c, ...column, 0]
    fields.push(...chunks, ...i64(groupBytes), ...i64(rows), 0)
  }
  fields.push(0)
  const size = Buffer.alloc(4)
  size.writeUInt32LE(fields.length)
  return Buffer.concat([Buffer.from(fields), size, magic])
}

async function* stream(header, tail) {
  yield header
  yield magic
  for (let i = 0; i < groups; i++) {
    yield page
    yield data
  }
  yield tail
}

const configured = JSON.parse(
  readFileSync(new URL('../../.runners.generated.local', import.meta.url), 'utf8'),
)
const analysis = values.jupyter
  ? configured.find((p) => p.id === 'jupyter' && p.reuseParquet)
  : configured[0]
assert.ok(analysis, 'Construisez les images avec npm run runners:build -- --jupyter.')
const id = randomUUID()
const env = { HOST: '127.0.0.1', TRAME_RUNNERS: JSON.stringify([{ ...analysis, timeoutMs: 240000 }]) }
const app = await createApp(env)
try {
  await app.listen(0, '127.0.0.1')
  const origin = 'http://127.0.0.1:' + app.getHttpServer().address().port
  const url = origin + '/api/runners'
  const {
    available,
    profiles: [profile],
  } = await (await fetch(url)).json()
  assert.ok(available, 'Démarrez Podman rootless.')
  const tail = footer()
  const size = magic.length + groupBytes * groups + tail.length
  const metadata = Buffer.from(
    JSON.stringify({
      profile: profile.id,
      version: profile.version,
      language: 'duckdb',
      inputs: {},
      source: 'SELECT count(*) AS lignes, sum(prix) AS somme FROM ventes',
      files: [{ name: 'ventes', size }],
      ...(values.jupyter && { parquet: { id, action: 'store' } }),
    }),
  )
  const header = Buffer.concat([Buffer.alloc(4), metadata])
  header.writeUInt32BE(metadata.length)
  console.log('Envoi de ' + size + ' octets sur la boucle locale avec écriture temporaire intégrale.')
  const start = performance.now()
  const response = await fetch(url + '/run', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(2100000),
    headers: {
      origin,
      'x-trame-run': '1',
      'content-type': 'application/octet-stream',
      'content-length': String(header.length + size),
    },
    duplex: 'half',
    body: stream(header, tail),
  })
  const result = await response.json()
  assert.equal(response.status, 200, result.message)
  assert.deepEqual(
    result.value,
    [{ lignes: rows * groups, somme: (groups * rows * (rows - 1)) / 2 }],
    result.error,
  )
  console.log(
    JSON.stringify({
      size,
      ...result.value[0],
      seconds: +((performance.now() - start) / 1000).toFixed(3),
      nodePeakRSSMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
    }),
  )
  if (values.jupyter) {
    const read = Buffer.from(
      JSON.stringify({
        profile: profile.id,
        version: profile.version,
        language: 'python',
        inputs: {},
        source: 'ventes.aggregate("sum(prix)").fetchone()[0]',
        files: [{ name: 'ventes', size }],
        parquet: { id, action: 'read' },
      }),
    )
    const length = Buffer.alloc(4)
    length.writeUInt32BE(read.length)
    const startRead = performance.now()
    const second = await fetch(url + '/run', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(250000),
      headers: { origin, 'x-trame-run': '1', 'content-type': 'application/octet-stream' },
      body: Buffer.concat([length, read]),
    })
    const data = await second.json()
    assert.equal(second.status, 200, data.message)
    assert.equal(data.value, result.value[0].somme, data.error)
    console.log(
      JSON.stringify({
        pythonBytes: read.length + 4,
        somme: data.value,
        seconds: +((performance.now() - startRead) / 1000).toFixed(3),
      }),
    )
  }
} finally {
  await app.close()
}
