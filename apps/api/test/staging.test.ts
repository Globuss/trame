import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { chmod, link, lstat, readFile, rename, truncate, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { test, type TestContext } from 'node:test'
import { KERNEL_IDLE_MS, MAX_RELATION_BYTES } from '@trame/execution-contract'
import { Execution } from '../src/runners/application/execute'
import { Frame } from '../src/runners/application/frame'
import type { RunnerJob } from '../src/runners/application/ports'
import type { FileGroup } from '../src/runners/domain/protocol'
import { profiles } from '../src/runners/domain/profiles'
import { PrivateStaging } from '../src/runners/infrastructure/staging'

const parts = [Buffer.from('PAR1ventesPAR1'), Buffer.from('PAR1tauxPAR1')]
const items = parts.map((part, i) => ({ name: 'table' + i, size: part.length }))
const aliases = items.map(({ size }, i) => ({ name: 'source' + i, size }))
const id = randomUUID()
const version = 'a'.repeat(64)
const signal = new AbortController().signal
const expired = { problem: 'expired' }
const paths = async (files: RunnerJob['files']) => files.map((file) => file.path)

function frame(bytes: Buffer[] = []) {
  async function* chunks() {
    for (const part of bytes) {
      yield part.subarray(0, 3)
      yield part.subarray(3)
    }
  }
  return new Frame(chunks(), signal)
}

function setup(t: TestContext) {
  const stage = new PrivateStaging()
  t.after(() => stage.shutdown())
  function group(action: FileGroup['action'], key: string = id): FileGroup {
    return { action, version, id: key }
  }
  const store = (key?: string) =>
    stage.withFiles(items, frame(parts), signal, paths, group('store', key))
  const read = (key?: string) => stage.withFiles(aliases, frame(), signal, paths, group('read', key))
  const close = (key?: string) => stage.withFiles([], frame(), signal, paths, group('close', key))
  return { stage, group, store, read, close }
}

test('sans réutilisation, les fichiers disparaissent dès la fin du calcul', async (t) => {
  const { stage } = setup(t)
  const [file] = await stage.withFiles(items, frame(parts), signal, paths)
  await assert.rejects(lstat(dirname(file)), { code: 'ENOENT' })
})

test('seul le résultat Parquet est transmis puis supprimé, indépendamment du lot source', async (t) => {
  const { stage, store, read } = setup(t)
  const originals = await store()
  let path = ''
  const result = await stage.withRelation(
    'synthese',
    parts[0].length,
    signal,
    async (output) => {
      path = output.path
      assert.equal(output.maxBytes, parts[0].length)
      assert.match(path, /\/trame-relation-[a-zA-Z0-9]{6}\/0\.parquet$/)
      assert.notEqual(dirname(path), dirname(originals[0]))
      assert.equal((await lstat(dirname(path))).mode & 0o777, 0o700)
      const file = await lstat(path)
      assert.equal(file.mode & 0o777, 0o600)
      assert.equal(file.size, 0)
      await writeFile(path, parts[0])
    },
    async (files, bytes) => {
      assert.equal(bytes, parts[0].length)
      assert.deepEqual(files, [{ path, name: 'synthese' }])
      return readFile(files[0].path)
    },
  )
  assert.deepEqual(result, parts[0])
  await assert.rejects(lstat(dirname(path)), { code: 'ENOENT' })
  assert.deepEqual(await read(), originals)
})

test('un résultat incomplet, remplacé ou hors quota ne parvient jamais au consommateur', async (t) => {
  const { stage } = setup(t)
  const cases: ((path: string) => Promise<void>)[] = [
    (path) => truncate(path, 0),
    (path) => writeFile(path, 'PAR1PAR1'),
    (path) => writeFile(path, 'ABCDtestPAR1'),
    (path) => writeFile(path, 'PAR1testABCD'),
    (path) => writeFile(path, 'PAR1montantPAR1'),
    (path) => chmod(path, 0o644),
    (path) => link(path, path + '.alias'),
    (path) => rename(path, path + '.original'),
    async (path) => {
      await rename(path, path + '.original')
      await writeFile(path, parts[0], { mode: 0o600 })
    },
  ]
  for (const change of cases) {
    let path = ''
    await assert.rejects(
      stage.withRelation(
        'synthese',
        parts[0].length,
        signal,
        async (output) => {
          path = output.path
          await writeFile(path, parts[0])
          await change(path)
        },
        async () => assert.fail('Le résultat non vérifié a été publié.'),
      ),
      { problem: 'relation' },
    )
    await assert.rejects(lstat(dirname(path)), { code: 'ENOENT' })
  }
})

test('le fichier intermédiaire disparaît en cas d’erreur ou d’annulation à chaque étape', async (t) => {
  const { stage } = setup(t)
  for (const phase of ['production', 'consommation']) {
    for (const abort of [true, false]) {
      const controller = new AbortController()
      let path = ''
      const stop = () => {
        if (abort) controller.abort()
        else throw new Error('test')
      }
      await assert.rejects(
        stage.withRelation(
          'synthese',
          1024,
          controller.signal,
          async (output) => {
            path = output.path
            await writeFile(path, parts[0])
            if (phase === 'production') stop()
          },
          async () => {
            assert.equal(phase, 'consommation')
            stop()
          },
        ),
        abort ? { name: 'AbortError' } : { message: 'test' },
      )
      await assert.rejects(lstat(dirname(path)), { code: 'ENOENT' })
    }
  }
})

test('les paramètres du fichier intermédiaire sont validés avant la production', async (t) => {
  const { stage } = setup(t)
  const produce = async () => assert.fail('La production ne doit pas démarrer.')
  for (const quota of [0, -1, 11, 99.5, Number.NaN, Infinity, MAX_RELATION_BYTES + 1])
    await assert.rejects(stage.withRelation('vue', quota, signal, produce, paths), { problem: 'limit' })
  await assert.rejects(stage.withRelation('../vue', 1024, signal, produce, paths), {
    problem: 'invalid',
  })
  await assert.rejects(stage.withRelation('vue', 1024, AbortSignal.abort(), produce, paths), {
    name: 'AbortError',
  })
  await stage.shutdown()
  await assert.rejects(stage.withRelation('vue', 1024, signal, produce, paths), {
    problem: 'unavailable',
  })
})

test('la relecture autorise un autre alias et conserve le format, même à taille égale', async (t) => {
  const { stage, group, close } = setup(t)
  const contents = Buffer.from('n;été\n1;août\n')
  const file = { name: 'ventes', size: contents.length, format: 'csv' as const }
  // La découpe de frame après trois octets sépare les octets du premier é.
  const original = await stage.withFiles([file], frame([contents]), signal, paths, group('store'))
  assert.match(original[0], /\/0\.csv$/)
  assert.deepEqual(await readFile(original[0]), contents)
  for (const format of ['tsv', undefined] as const) {
    await assert.rejects(stage.withFiles([{ ...file, format }], frame(), signal, paths, group('read')), {
      problem: 'invalid',
    })
  }
  const renamed = [{ ...file, name: 'commandes' }]
  assert.deepEqual(await stage.withFiles(renamed, frame(), signal, paths, group('read')), original)
  await close()
  await assert.rejects(lstat(dirname(original[0])), { code: 'ENOENT' })
})

test('les données binaires ou un UTF-8 interrompu ne sont jamais mises en cache comme texte', async (t) => {
  const { stage, group } = setup(t)
  for (const bytes of [
    Buffer.from('valeur\n\0'),
    Buffer.from([0x61, 0x0a, 0xff]),
    Buffer.from([0x61, 0x0a, 0xc3]),
  ]) {
    const files = [{ name: 'vente', size: bytes.length, format: 'tsv' as const }]
    await assert.rejects(stage.withFiles(files, frame([bytes]), signal, paths, group('store')), {
      problem: 'invalid',
    })
    await assert.rejects(stage.withFiles(files, frame(), signal, paths, group('read')), expired)
  }
})

test('le même jeu garde ses fichiers privés et accepte de nouveaux alias sans second transfert', async (t) => {
  const { stage, group, store, read, close } = setup(t)
  const initial = await store()
  assert.equal((await lstat(dirname(initial[0]))).mode & 0o777, 0o700)
  for (const file of initial) assert.equal((await lstat(file)).mode & 0o777, 0o600)
  const run = async (files: RunnerJob['files']) => {
    assert.deepEqual(
      files.map((file) => file.name),
      aliases.map((alias) => alias.name),
    )
    assert.deepEqual(await Promise.all(files.map((file) => readFile(file.path))), parts)
    return paths(files)
  }
  assert.deepEqual(await stage.withFiles(aliases, frame(), signal, run, group('read')), initial)
  await assert.rejects(store(), { problem: 'conflict' })
  await assert.rejects(read(randomUUID()), expired)
  for (const action of ['read', 'close'] as const) {
    await assert.rejects(
      stage.withFiles(action === 'read' ? items : [], frame(), signal, paths, {
        ...group(action),
        version: 'b'.repeat(64),
      }),
      expired,
    )
  }
  for (const invalid of [items.slice(1), [...items].reverse()]) {
    await assert.rejects(stage.withFiles(invalid, frame(), signal, paths, group('read')), {
      problem: 'invalid',
    })
  }
  assert.deepEqual(await read(), initial)
  assert.deepEqual(await close(), [])
  await assert.rejects(lstat(dirname(initial[0])), { code: 'ENOENT' })
  await assert.rejects(read(), expired)
  assert.deepEqual(await close(), [])
})

test('aucun dépôt après transfert incomplet, annulation, erreur de cellule ou exception', async (t) => {
  const { stage, group, read } = setup(t)
  await assert.rejects(stage.withFiles(items, frame(parts.slice(0, 1)), signal, paths, group('store')), {
    problem: 'invalid',
  })
  await assert.rejects(read(), expired)
  for (const outcome of ['abort', 'error', 'throw']) {
    const controller = new AbortController()
    let path = ''
    const result = stage.withFiles(
      items,
      frame(parts),
      controller.signal,
      async (files) => {
        path = files[0].path
        if (outcome === 'abort') controller.abort()
        if (outcome === 'throw') throw new Error('test')
        return { error: 'test' }
      },
      group('store'),
    )
    if (outcome === 'error') assert.deepEqual(await result, { error: 'test' })
    else await assert.rejects(result)
    assert.ok(path)
    await assert.rejects(lstat(dirname(path)), { code: 'ENOENT' })
    await assert.rejects(read(), expired)
  }
})

test('une fermeture pendant la lecture attend la fin du calcul et bloque les autres lecteurs', async (t) => {
  const { stage, group, store, read, close } = setup(t)
  const [file] = await store()
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const operation = stage.withFiles(
    items,
    frame(),
    signal,
    async () => {
      started.resolve()
      await finish.promise
    },
    group('read'),
  )
  await started.promise
  try {
    await assert.rejects(read(), { problem: 'busy' })
    const closing = close()
    await assert.rejects(read(), expired)
    assert.ok((await lstat(file)).isFile())
    finish.resolve()
    await closing
    await operation
    await assert.rejects(lstat(dirname(file)), { code: 'ENOENT' })
  } finally {
    finish.resolve()
  }
})

test('une lecture relance les dix minutes et une pièce tronquée invalide le jeu', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { store, read, close } = setup(t)
  const initial = await store()
  t.mock.timers.tick(KERNEL_IDLE_MS - 1)
  assert.deepEqual(await read(), initial)
  t.mock.timers.tick(KERNEL_IDLE_MS - 1)
  assert.deepEqual(await read(), initial)
  t.mock.timers.tick(KERNEL_IDLE_MS)
  await assert.rejects(read(), expired)
  await close()
  await assert.rejects(lstat(dirname(initial[0])), { code: 'ENOENT' })
  const [file] = await store()
  await truncate(file, 8)
  await assert.rejects(read(), expired)
  await assert.rejects(lstat(dirname(file)), { code: 'ENOENT' })
})

test('quatre jeux maximum et nettoyage complet à l’arrêt', async (t) => {
  const { stage, store, read, close } = setup(t)
  const active = await Promise.all([
    store(),
    store(randomUUID()),
    store(randomUUID()),
    store(randomUUID()),
  ])
  await assert.rejects(store(randomUUID()), { problem: 'busy' })
  await close()
  active.push(await store(randomUUID()))
  await stage.shutdown()
  for (const [file] of active) await assert.rejects(lstat(dirname(file)), { code: 'ENOENT' })
  await assert.rejects(read(), { problem: 'unavailable' })
})

test('un unique dépôt DuckDB puis une lecture Python sans pièce sur un profil autorisé', async (t) => {
  const image = 'sha256:' + 'c'.repeat(64)
  const defaults = { label: 'Test', images: { duckdb: image, python: image }, jupyter: ['python'] }
  const available = profiles({
    TRAME_RUNNERS: JSON.stringify([
      { ...defaults, id: 'simple' },
      { ...defaults, id: 'reuse', reuseParquet: true },
    ]),
  })
  const jobs: RunnerJob[] = []
  const engine = new Execution(
    available,
    {
      ready: async () => true,
      async execute(job) {
        jobs.push(job)
        return Buffer.from('{"value":1,"stdout":""}')
      },
    },
    new PrivateStaging(),
  )
  t.after(() => engine.onModuleDestroy())

  function run(action: FileGroup['action'], payload: Buffer[] = [], profile = available[1]) {
    const header = Buffer.from(
      JSON.stringify({
        profile: profile.id,
        version: profile.version,
        source: action === 'close' ? '' : '1',
        language: action === 'read' ? 'python' : 'duckdb',
        files: action === 'close' ? [] : action === 'store' ? items : aliases,
        inputs: {},
        parquet: { id, action },
      }),
    )
    const length = Buffer.alloc(4)
    length.writeUInt32BE(header.length)
    const body = Buffer.concat([length, header, ...payload])
    return engine.run(
      (async function* () {
        yield body
      })(),
      body.length,
      signal,
    )
  }
  await assert.rejects(run('store', parts, available[0]), { problem: 'invalid' })
  await assert.rejects(run('store'), { problem: 'invalid' })
  await run('store', parts)
  await assert.rejects(run('read', parts), { problem: 'invalid' })
  await run('read')
  await run('close')
  await assert.rejects(run('read'), expired)
  assert.equal(jobs.length, 2)
  assert.deepEqual(await paths(jobs[1].files), await paths(jobs[0].files))
  assert.deepEqual(JSON.parse(jobs[1].stdin.toString()), {
    source: '1',
    language: 'python',
    inputs: {},
    files: aliases.map((file) => file.name),
  })
})
