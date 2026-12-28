import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { KernelSessions } from '../src/runners/application/kernel-sessions'
import type { KernelChannel } from '../src/runners/application/ports'
import { profiles } from '../src/runners/domain/profiles'
import { plan } from '../src/runners/domain/protocol'

const image = 'sha256:' + 'b'.repeat(64)
const config = {
  id: 'local',
  label: 'Local',
  images: { python: image, typescript: image },
  jupyter: ['python'],
  pythonFunctions: true,
  pythonSessionFunctions: true,
}
const read = (patch: Record<string, unknown> = {}) =>
  profiles({ TRAME_RUNNERS: JSON.stringify([{ ...config, ...patch }]) })[0]
const profile = read()
const id = randomUUID()
const publication = randomUUID()
const fn = { alias: 'calcul', name: 'produit', publication }
const pythonSession = { id, bindings: [fn] }
const request = {
  profile: profile.id,
  version: profile.version,
  language: 'typescript',
  source: 'calcul(7)',
  inputs: {},
  files: [],
  pythonSession,
}
const py = {
  ...request,
  language: 'python',
  source: 'def produit(x): return x * base',
  pythonSession: undefined,
  session: { id, action: 'open' },
  publication,
}
const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const signal = new AbortController().signal
const planned = plan(request, [profile])
const job = { ...planned.job, files: [] }

test('réserve la publication et les appels au profil Python interactif compatible', () => {
  for (const patch of [
    { jupyter: undefined },
    { pythonFunctions: undefined },
    { pythonSessionFunctions: false },
  ])
    assert.throws(() => read(patch))
  const legacy = read({ pythonSessionFunctions: undefined })
  for (const header of [request, py]) {
    assert.throws(() => plan({ ...header, version: legacy.version }, [legacy]), { problem: 'invalid' })
  }
  for (const patch of [
    { inputs: { calcul: 1 } },
    { pythonBindings: [] },
    { language: 'python' },
    { publication },
    { pythonSession: { id, bindings: [] } },
    { pythonSession: { id, bindings: [fn, fn] } },
    { pythonSession: { id: 'invalide', bindings: [fn] } },
    ...[
      { name: 'x.y' },
      { alias: 'console' },
      { publication: id },
      { publication: 42 },
      { source: 'x' },
    ].map((fields) => ({ pythonSession: { id, bindings: [{ ...fn, ...fields }] } })),
  ])
    assert.throws(() => plan({ ...request, ...patch }, [profile]), { problem: 'invalid' })
  for (const patch of [
    { publication: id },
    { publication: 0 },
    { session: undefined },
    { session: { id, action: 'inspect', cursor: 0 } },
  ])
    assert.throws(() => plan({ ...py, ...patch }, [profile]), { problem: 'invalid' })
  assert.deepEqual(JSON.parse(job.stdin.toString()), {
    language: 'typescript',
    source: 'calcul(7)',
    inputs: {},
    files: [],
    pythonAliases: ['calcul'],
  })
  const producer = JSON.parse(plan(py, [profile]).job.stdin.toString())
  assert.equal(producer.publication, publication)
  assert.ok(!JSON.stringify(producer).includes(id))
})

function setup(t: TestContext, node: KernelChannel['request']) {
  const close = t.mock.fn(async () => {})
  const python = t.mock.fn(async (input: Buffer) => {
    const data = JSON.parse(input.toString())
    if (data.op === 'invoke') {
      assert.deepEqual(data, {
        language: 'python',
        op: 'invoke',
        name: 'produit',
        publication,
        args: [7],
      })
      return json({ value: 42, stdout: 'sortie privée' })
    }
    return json({ value: null, stdout: '' })
  })
  const sessions = new KernelSessions({
    ready: async () => true,
    open: async (_job, _signal, purpose) =>
      purpose === 'caller' ? { request: node, close } : { request: python, close: async () => {} },
    execute: async () => assert.fail(),
  })
  t.after(() => sessions.shutdown())
  const session = plan(py, [profile])
  const open = () => sessions.handle(session.session!, { ...session.job, files: [] }, signal)
  const call = (abort = signal) => sessions.call(planned.live!, job, planned.callAliases, abort)
  return { sessions, call, open, close, python }
}

test('réserve le kernel pour toute la cellule, relaie la valeur seule et ferme le moteur appelant', async (t) => {
  const final = {
    value: 42,
    stdout: '',
    calls: [{ alias: 'calcul', arguments: ['number'], result: 'number', count: 1 }],
  }
  const { sessions, call, open, close, python } = setup(t, async (input) => {
    if (input.equals(job.stdin)) return json({ invoke: 'calcul', args: [7] })
    assert.deepEqual(JSON.parse(input.toString()), { value: 42 })
    return json(final)
  })
  await assert.rejects(call(), { problem: 'expired' })
  await open()
  await assert.rejects(
    sessions.call({ ...planned.live!, version: 'autre' }, job, planned.callAliases, signal),
    { problem: 'expired' },
  )
  const result = call()
  await assert.rejects(call(), { problem: 'busy' })
  assert.deepEqual(await result, final)
  assert.equal(close.mock.callCount(), 1)
  assert.equal(python.mock.callCount(), 2)
})

test('interdit un autre alias, une commande supplémentaire ou des arguments invalides avant Python', async (t) => {
  for (const frame of [
    { invoke: 'autre', args: [] },
    { invoke: 'calcul', args: [], source: 'x' },
    { invoke: 'calcul', args: {} },
    { invoke: 'calcul', args: [Number.MAX_SAFE_INTEGER + 1] },
  ]) {
    const { call, open, close, python } = setup(t, async () => json(frame))
    await open()
    await assert.rejects(call(), { problem: 'failure' })
    assert.equal(python.mock.callCount(), 1)
    assert.equal(close.mock.callCount(), 1)
  }
})

test('une annulation interrompt les deux moteurs et interdit la reprise silencieuse', async (t) => {
  const stop = new AbortController()
  const { call, open, close, python } = setup(t, async () => {
    stop.abort()
    return json({ invoke: 'calcul', args: [7] })
  })
  await open()
  await assert.rejects(call(stop.signal), { problem: 'timeout' })
  assert.equal(close.mock.callCount(), 1)
  assert.equal(python.mock.callCount(), 1)
  await assert.rejects(call(), { problem: 'expired' })
})
