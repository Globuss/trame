#!/usr/bin/env node
// Après compilation de l’API, lancer depuis la racine du dépôt.
// node tools/runners/large-parquet.mjs --simulate --mib 8
// Pour tester Podman, définir TRAME_RUNNERS et préparer la VM et l’image DuckDB.
// node tools/runners/large-parquet.mjs --profile analyse
//
// HTTP transporte chaque octet (20 Gio par défaut). Le serveur vérifie le flux
// sans l’écrire. Séparément, Podman monte un Parquet creux de même taille logique.
// Une seule ligne et le pied de fichier occupent des blocs. Ce test ne mesure ni
// l’écriture sur disque de 20 Gio ni la lecture de 20 Gio de lignes par DuckDB.
import assert from 'node:assert/strict'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'

const require = createRequire(import.meta.url)
const MiB = 1024 ** 2
const zeros = Buffer.alloc(MiB)
const name = 'echantillon'
const query = 'SELECT count(*) AS lignes, sum(prix) AS total FROM echantillon'
// Fixture de libs/kernels/src/duckdb.test.ts, générée avec SELECT 123 AS prix.
const seed = Buffer.from(
  'UEFSMRUAFRQVFCwVAhUAFQYVBgAAAgAAAAIBewAAABUCGSw1ABgNZHVja2RiX3NjaGVtYRUCABUCJQIYBHByaXglIgAWAhkcGRwmABwVAhkVABkYBHByaXgVABYCFjYWNiYIPBgEewAAABgEewAAABYAKAR7AAAAGAR7AAAAEREAAAAWNhYCJggWNgAoKER1Y2tEQiB2ZXJzaW9uIHYxLjUuNCAoYnVpbGQgMDhlMzRjNDQ3YikZHBwAAACdAAAAUEFSMQ==',
  'base64',
)
const start = seed.length - 8 - seed.readUInt32LE(seed.length - 8)
const head = seed.subarray(0, start)
const footer = seed.subarray(start)

async function* body(header, bytes) {
  yield header
  yield head
  for (let left = bytes - seed.length; left > 0; left -= MiB) {
    yield left >= MiB ? zeros : zeros.subarray(0, left)
  }
  yield footer
}

// Les fragments HTTP peuvent couper n’importe où, même au milieu de PAR1.
function checkChunk(chunk, offset, bytes) {
  const end = bytes - footer.length
  while (chunk.length) {
    const expected =
      offset < head.length
        ? head.subarray(offset)
        : offset < end
          ? zeros.subarray(0, Math.min(MiB, end - offset))
          : footer.subarray(offset - end)
    const length = Math.min(chunk.length, expected.length)
    assert.ok(length && chunk.subarray(0, length).equals(expected.subarray(0, length)))
    chunk = chunk.subarray(length)
    offset += length
  }
  return offset
}

async function transfer(env, profileId, bytes) {
  const { createApp } = require('../../dist/apps/api/app.js')
  let received = 0
  const staging = {
    async withFiles(files, frame, signal, run) {
      assert.deepEqual(files, [{ name, size: bytes }])
      for await (const chunk of frame.read(bytes)) {
        signal.throwIfAborted()
        received = checkChunk(chunk, received, bytes)
      }
      assert.equal(received, bytes)
      return run([])
    },
  }
  // Le serveur éphémère ne donne aucun accès à la VM, même pendant le test réel.
  const runner = {
    ready: async () => true,
    execute: async () => Buffer.from(JSON.stringify({ value: received, stdout: '' })),
  }
  const app = await createApp(env, undefined, undefined, { runner, staging })
  try {
    await app.listen(0, '127.0.0.1')
    const origin = 'http://127.0.0.1:' + app.getHttpServer().address().port
    const url = origin + '/api/runners'
    const catalog = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) })
    assert.equal(catalog.status, 200)
    const { enabled, available, profiles } = await catalog.json()
    const profile = profiles.find((item) => item.id === profileId)
    assert.ok(enabled && available && profile?.languages.includes('duckdb'))
    const metadata = {
      profile: profile.id,
      version: profile.version,
      language: 'duckdb',
      source: query,
      inputs: {},
      files: [{ name, size: bytes }],
    }
    const json = Buffer.from(JSON.stringify(metadata))
    const header = Buffer.concat([Buffer.alloc(4), json])
    header.writeUInt32BE(json.length)
    const started = performance.now()
    const response = await fetch(url + '/run', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(1800_000),
      headers: {
        origin,
        'x-trame-run': '1',
        'content-type': 'application/octet-stream',
        'content-length': String(header.length + bytes),
      },
      duplex: 'half',
      body: body(header, bytes),
    })
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.value, bytes)
    assert.equal(received, bytes)
    const seconds = (performance.now() - started) / 1000
    console.log(
      JSON.stringify({
        test: 'http-loopback',
        receivedBytes: received,
        headerBytes: header.length,
        seconds: +seconds.toFixed(3),
        MiBPerSecond: +(received / MiB / seconds).toFixed(1),
        nodePeakRSSMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
      }),
    )
    return metadata
  } finally {
    await app.close()
  }
}

async function sparseFile(path, bytes) {
  const file = await open(path, constants.O_RDWR | constants.O_NOFOLLOW)
  try {
    // Tester le support des fichiers creux sur 64 Mio. APFS matérialise les petits trous.
    // Les décalages du groupe de lignes restent inchangés. Seul le pied est déplacé.
    for (const size of new Set([64 * MiB, bytes])) {
      await file.truncate(start)
      const { bytesWritten } = await file.write(footer, 0, footer.length, size - footer.length)
      assert.equal(bytesWritten, footer.length)
      await file.sync()
      const stat = await file.stat()
      assert.equal(stat.size, size)
      if (size >= 64 * MiB)
        assert.ok(stat.blocks * 512 < MiB, 'Le système de fichiers ne conserve pas le trou.')
    }
    const last = Buffer.alloc(footer.length)
    const { bytesRead } = await file.read(last, 0, last.length, bytes - last.length)
    assert.ok(bytesRead === last.length && last.equals(footer))
    return (await file.stat()).blocks * 512
  } finally {
    await file.close()
  }
}

async function mountedQuery(metadata, profiles) {
  const { Podman } = require('../../dist/apps/api/runners/infrastructure/podman.js')
  const { PrivateStaging } = require('../../dist/apps/api/runners/infrastructure/staging.js')
  const { Frame } = require('../../dist/apps/api/runners/application/frame.js')
  const { plan, result } = require('../../dist/apps/api/runners/domain/protocol.js')
  const { job, size } = plan(metadata, profiles)
  const podman = new Podman()
  assert.ok(await podman.ready(AbortSignal.timeout(8000)), 'Podman local indisponible.')
  const signal = AbortSignal.timeout(job.timeoutMs)
  async function* fixture() {
    yield seed
  }
  const frame = new Frame(fixture(), signal)
  // Le répertoire privé et son nettoyage sont ceux de production. Seule la
  // fixture de 196 octets est déposée avant la création du trou de test.
  await new PrivateStaging().withFiles([{ name, size: seed.length }], frame, signal, async (files) => {
    await frame.end()
    const allocatedBytes = await sparseFile(files[0].path, size)
    const started = performance.now()
    const output = result(await podman.execute({ ...job, files }, signal))
    assert.deepEqual(output.value, [{ lignes: 1, total: 123 }], 'Résultat DuckDB inattendu.')
    console.log(
      JSON.stringify({
        test: 'podman-duckdb',
        logicalBytes: size,
        allocatedBytes,
        footerOffset: size - footer.length,
        result: output.value,
        seconds: +((performance.now() - started) / 1000).toFixed(3),
      }),
    )
  })
}

async function main() {
  const { values } = parseArgs({
    options: {
      simulate: { type: 'boolean' },
      profile: { type: 'string' },
      mib: { type: 'string', default: '20480' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) {
    console.log('node tools/runners/large-parquet.mjs [--simulate | --profile ID] [--mib 20480]')
    console.log(
      'Avec --simulate, transfert HTTP réel uniquement. Sinon, configurez TRAME_RUNNERS et démarrez Podman au préalable.',
    )
    return
  }
  const size = Number(values.mib)
  assert.ok(Number.isSafeInteger(size) && size >= 1 && size <= 131072, 'Taille en Mio invalide.')
  assert.ok(!values.simulate || !values.profile, 'Choisissez --simulate ou --profile.')
  assert.ok(
    values.simulate || process.env.TRAME_RUNNERS,
    'Configurez TRAME_RUNNERS ou choisissez --simulate.',
  )
  const env = {
    HOST: '127.0.0.1',
    TRAME_RUNNERS: values.simulate
      ? JSON.stringify([
          {
            id: 'simulation',
            label: 'Simulation HTTP',
            images: { duckdb: 'sha256:' + '0'.repeat(64) },
            maxFileMiB: size,
          },
        ])
      : process.env.TRAME_RUNNERS,
  }
  const { profiles } = require('../../dist/apps/api/runners/domain/profiles.js')
  const candidates = profiles(env).filter(
    (item) =>
      item.images.duckdb && item.maxFileMiB >= size && (!values.profile || item.id === values.profile),
  )
  assert.equal(
    candidates.length,
    1,
    'Sélectionnez un profil DuckDB unique avec --profile et vérifiez maxFileMiB.',
  )
  console.log(
    values.simulate
      ? 'Transfert HTTP réel, sans Podman ni écriture du fichier.'
      : 'Transfert HTTP réel puis montage du Parquet creux dans Podman.',
  )
  const metadata = await transfer(env, candidates[0].id, size * MiB)
  if (!values.simulate) await mountedQuery(metadata, candidates)
}

main().catch((error) => {
  if (error.code === 'MODULE_NOT_FOUND')
    console.error('Compilez d’abord l’API avec npm run nx -- build api.')
  else if (error.code === 'ERR_ASSERTION') console.error(error.message)
  else
    console.error(
      'Échec du test. Vérifiez le profil, l’API compilée et la disponibilité de Podman.',
      error.code ?? error.cause?.code ?? '',
    )
  process.exitCode = 1
})
