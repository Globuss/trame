import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createApp } from '../../dist/apps/api/app.js'

const large = process.argv.includes('--large')
const size = (large ? 200 : 5) * 1024 ** 2
const total = size / 40 - 1
const id = randomUUID()
const env = {
  HOST: '127.0.0.1',
  TRAME_LAKE_IMAGE: readFileSync(new URL('../../.lake-image.local', import.meta.url), 'utf8').trim(),
}
async function start() {
  const app = await createApp(env)
  await app.listen(0, env.HOST)
  return app
}

// Un fragment à la fois, sans créer de fichier ni assembler les 200 Mio côté client.
function* csv() {
  yield 'id,nature,montant,secteur,lot,reference\n'
  yield '10000000,L,10000,FR,10000000,F000000000\n'
  const line = '10000001,S,12000,FR,10000001,F000000001\n'
  const chunk = line.repeat(16384)
  let left = total - 1
  for (; left >= 16384; left -= 16384) yield chunk
  if (left) yield line.repeat(left)
}

let app = await start()
async function post(command, status = 200) {
  const origin = await app.getUrl()
  const header = Buffer.from(JSON.stringify({ id, ...command }))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(header.length)
  const upload = command.action === 'import'
  async function* body() {
    yield length
    yield header
    if (upload) yield* csv()
  }
  const response = await fetch(origin + '/api/lake', {
    method: 'POST',
    body: body(),
    duplex: 'half',
    headers: {
      origin,
      'X-Trame-Run': '1',
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(4 + header.length + (upload ? size : 0)),
    },
  })
  const data = await response.json()
  assert.equal(
    response.status,
    status,
    command.action + ' ' + response.status + ' ' + (data.message ?? ''),
  )
  return data
}

try {
  const original = await post({ action: 'import', format: 'csv' })
  assert.equal(original.total, total)
  assert.equal(original.rows.length, 50)
  console.log('Import confirmé,', total, 'lignes et 50 lignes en aperçu.')
  const write = {
    action: 'replace',
    column: 'nature',
    from: 'L',
    to: 'LOL',
    expected: original.version,
    operationId: randomUUID(),
  }
  const next = await post(write)
  assert.equal(next.changed, 1)
  assert.deepEqual(next.versions, [next.version, original.version])
  await app.close()
  app = await start()
  const replay = await post(write)
  assert.deepEqual(replay.versions, next.versions)
  await post({ ...write, operationId: randomUUID() }, 409)
  for (const [version, nature] of [
    [original.version, 'L'],
    [next.version, 'LOL'],
  ]) {
    const query = await post({
      action: 'read',
      version,
      sql: "SELECT nature, count(*) AS nb FROM donnees WHERE nature <> 'S' GROUP BY nature",
    })
    assert.deepEqual(query.rows, [{ nature, nb: 1 }])
    assert.equal(query.version, version)
    assert.deepEqual(query.versions, next.versions)
  }
  await post({ action: 'read', sql: 'DELETE FROM donnees' }, 400)
  console.log('Reprise, versions, correction unique, conflit et lecture seule vérifiés.')
} finally {
  try {
    await post({ action: 'remove' })
    await post({ action: 'read' }, 410)
    console.log('Volume de test supprimé.')
  } finally {
    await app.close()
  }
}
