import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { MAX_INPUTS, MAX_SOURCE } from '@trame/execution-contract'
import { KernelSessions } from '../src/runners/application/kernel-sessions'
import { profiles } from '../src/runners/domain/profiles'
import { plan, result } from '../src/runners/domain/protocol'

const image = 'sha256:' + 'b'.repeat(64)
const images = { python: image, typescript: image, javascript: image, rust: image }
const config = { id: 'local', label: 'Local', images, pythonFunctions: true, jupyter: ['python'] }
const read = (patch: Record<string, unknown> = {}) =>
  profiles({ TRAME_RUNNERS: JSON.stringify([{ ...config, ...patch }]) })[0]
const profile = read()
const request = {
  profile: profile.id,
  version: profile.version,
  language: 'javascript',
  source: 'total(10)',
  inputs: {},
  files: [],
}
const fn = { name: 'total', signature: 'total(prix)', documentation: '' }
const binding = { source: 'def total(prix): return prix', names: { total: 'total' } }
const data = { value: null, stdout: '', functions: [fn] }
const json = (value: unknown) => Buffer.from(JSON.stringify(value))

test('exige une activation explicite sur un profil avec les deux moteurs', () => {
  for (const patch of [
    { pythonFunctions: false },
    { pythonFunctions: 'true' },
    { images: { javascript: image }, jupyter: undefined },
    { images: { python: image } },
  ])
    assert.throws(() => read(patch))
  const legacy = read({ pythonFunctions: undefined })
  assert.notEqual(legacy.version, profile.version)
  const base = { ...request, version: legacy.version }
  assert.throws(() => plan({ ...base, pythonBindings: [binding] }, [legacy]), { problem: 'invalid' })
  const python = plan({ ...base, language: 'python' }, [legacy])
  assert.equal(JSON.parse(python.job.stdin.toString()).pythonFunctions, undefined)
  assert.throws(() => result(json(data), python), { problem: 'failure' })
})

test('contrôle le type, les alias et les noms avant de préparer le conteneur', () => {
  for (const pythonBindings of [
    [],
    [binding, binding],
    [{ ...binding, names: {} }],
    [{ ...binding, names: { total: 'parseInt' } }],
    [{ ...binding, names: { globalThis: 'total' } }],
    [{ ...binding, source: null }],
    [{ ...binding, alias: 'total' }],
  ])
    assert.throws(() => plan({ ...request, pythonBindings }, [profile]), { problem: 'invalid' })
  const call = { ...request, pythonBindings: [binding] }
  assert.throws(() => plan({ ...call, language: 'python' }, [profile]), { problem: 'invalid' })
})

test('partage les noms et le plafond des appels avec les fonctions Rust', () => {
  const mixed = read({ rustFunctions: true })
  const base = { ...request, version: mixed.version }
  const calculation = plan({ ...base, language: 'rust', source: 'pub fn prix() -> i32 { 42 }' }, [mixed])
  const ticket = calculation.cache!.seal('AGFzbQEAAAA=', [
    { name: 'prix', params: [], returns: 'i32', signature: 'prix() -> i32', documentation: '' },
  ])
  const link = { namespace: 'tarifs', names: ['prix'], ticket }
  const call = {
    ...base,
    source: 'total(tarifs.prix())',
    pythonBindings: [binding],
    rustModules: [link],
  }
  const job = JSON.parse(plan(call, [mixed]).job.stdin.toString())
  assert.equal(job.rustModules[0].namespace, link.namespace)
  assert.deepEqual(job.pythonBindings, call.pythonBindings)
  assert.throws(() => plan({ ...call, rustModules: [{ ...link, namespace: 'total' }] }, [mixed]), {
    problem: 'invalid',
  })
  const names = Object.fromEntries(Array.from({ length: 64 }, (_, i) => ['alias_' + i, 'total']))
  assert.throws(() => plan({ ...call, pythonBindings: [{ ...binding, names }] }, [mixed]), {
    problem: 'limit',
  })
})

test('borne les sources Python en octets et les alias par calcul', () => {
  const full = 'é'.repeat(MAX_SOURCE / 2)
  const sources = Array.from({ length: MAX_INPUTS / MAX_SOURCE }, (_, i) => ({
    source: full,
    names: { ['alias_' + i]: 'total' },
  }))
  const names = Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['alias_' + i, 'total']))
  for (const pythonBindings of [
    [{ ...binding, source: full + 'x' }],
    [...sources, binding],
    [{ ...binding, names }],
  ])
    assert.throws(() => plan({ ...request, pythonBindings }, [profile]), { problem: 'limit' })
})

test('seul Python fournit ces signatures, sans module ni métadonnées arbitraires', () => {
  const python = plan({ ...request, language: 'python' }, [profile])
  assert.deepEqual(result(json(data), python), data)
  assert.throws(() => result(json(data), plan(request, [profile])), { problem: 'failure' })
  const large = Array.from({ length: 64 }, (_, i) => ({
    name: 'f' + i,
    signature: 'f' + i + '()',
    documentation: 'é'.repeat(512),
  }))
  for (const patch of [
    { wasm: 'AGFzbQEAAAA=' },
    { functions: [{ ...fn, source: 'privé' }] },
    { functions: large },
  ])
    assert.throws(() => result(json({ ...data, ...patch }), python), { problem: 'failure' })
})

test('les sessions Jupyter publient les fonctions lors du calcul, jamais lors de la complétion', async (t) => {
  const sessions = new KernelSessions({
    ready: async () => true,
    execute: async () => assert.fail(),
    open: async () => ({
      request: async () => json({ ...data, value: [] }),
      close: async () => {},
    }),
  })
  t.after(() => sessions.shutdown())
  const id = randomUUID()
  for (const action of ['open', 'run', 'complete']) {
    const complete = action === 'complete'
    const session = { action, id, ...(complete && { cursor: 1 }) }
    const calculation = plan({ ...request, session, language: 'python' }, [profile])
    const job = { ...calculation.job, files: [] }
    assert.equal(JSON.parse(job.stdin.toString()).pythonFunctions, complete ? undefined : true)
    const response = sessions.handle(calculation.session!, job, new AbortController().signal)
    if (complete) await assert.rejects(response, { problem: 'failure' })
    else assert.deepEqual(await response, { ...data, value: [] })
  }
})

test('n’accepte les résumés d’appels que pour les fonctions liées à la requête', () => {
  const job = plan({ ...request, pythonBindings: [binding] }, [profile])
  const call = { alias: 'total', count: 2, arguments: ['number'], result: 'number' }
  const response = { value: 12, stdout: '', calls: [call] }
  assert.deepEqual(result(json(response), job), response)
  assert.throws(() => result(json(response), plan(request, [profile])), { problem: 'failure' })
  for (const patch of [{ arguments: [12] }, { source: 'code' }, { alias: 'absent' }, { count: -1 }]) {
    assert.throws(() => result(json({ ...response, calls: [{ ...call, ...patch }] }), job), {
      problem: 'failure',
    })
  }
})
