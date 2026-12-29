import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createApp } from '../../dist/apps/api/app.js'

// Port, identifiant et volume propres à cet essai. Aucune clé de table utilisateur.
export async function withLakeTest(size, csv, run, { runners = false } = {}) {
  const id = randomUUID()
  const env = {
    HOST: '127.0.0.1',
    ...(runners && {
      TRAME_RUNNERS: readFileSync(new URL('../../.runners.generated.local', import.meta.url), 'utf8'),
    }),
    TRAME_LAKE_IMAGE: readFileSync(new URL('../../.lake-image.local', import.meta.url), 'utf8').trim(),
  }
  async function start() {
    const server = await createApp(env)
    await server.listen(0, env.HOST)
    return server
  }

  let app = await start()
  let created = false
  async function restart() {
    await app.close()
    app = await start()
  }

  async function request(command) {
    const origin = await app.getUrl()
    const header = Buffer.from(JSON.stringify({ ...command, id }))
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
    if (upload && response.ok) created = true
    return { status: response.status, data: await response.json() }
  }
  async function post(command, status = 200) {
    const result = await request(command)
    assert.equal(
      result.status,
      status,
      command.action + ' ' + result.status + ' ' + (result.data.message ?? ''),
    )
    return result.data
  }
  try {
    await run({ post, request, restart, ...(runners && { id, origin: () => app.getUrl() }) })
  } finally {
    try {
      if (created) {
        await post({ action: 'remove' })
        await post({ action: 'read' }, 410)
        console.log('Volume de test supprimé.')
      }
    } finally {
      await app.close()
    }
  }
}

// Un fragment à la fois, sans créer de fichier ni assembler les 200 Mio côté client.
export function* salesCsv(total) {
  yield 'id,nature,montant,secteur,lot,reference\n'
  yield '10000000,L,10000,FR,10000000,F000000000\n'
  const line = '10000001,S,12000,FR,10000001,F000000001\n'
  const chunk = line.repeat(16384)
  let left = total - 1
  for (; left >= 16384; left -= 16384) yield chunk
  if (left) yield line.repeat(left)
}
