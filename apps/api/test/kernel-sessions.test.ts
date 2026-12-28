import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { test, type TestContext } from 'node:test'
import { KERNEL_IDLE_MS, KERNEL_LIFETIME_MS } from '@trame/execution-contract'
import { KernelSessions } from '../src/runners/application/kernel-sessions'
import type { KernelChannel, RunnerJob } from '../src/runners/application/ports'
import { plan } from '../src/runners/domain/protocol'
import { profiles, publicProfile } from '../src/runners/domain/profiles'

const image = 'sha256:' + 'b'.repeat(64)
const config = {
  id: 'local',
  label: 'Local',
  images: { python: image, r: image, sql: image },
  jupyter: ['python', 'r'],
}
const [profile] = profiles({ TRAME_RUNNERS: JSON.stringify([config]) })
const id = randomUUID()
const request = { version: profile.version, language: 'python' as const, id }
const base = {
  profile: 'local',
  version: profile.version,
  language: 'python',
  source: '1',
  inputs: {},
  files: [],
}
const job: RunnerJob = { ...plan(base, [profile]).job, files: [] }
const signal = new AbortController().signal
const json = (request: unknown) => Buffer.from(JSON.stringify(request))
const value = { value: 42, stdout: '' }

test('la configuration réserve les sessions aux images autorisées et versionne leurs capacités', () => {
  const raw = (jupyter: unknown) => profiles({ TRAME_RUNNERS: JSON.stringify([{ ...config, jupyter }]) })
  for (const langs of [[], null, 'python', ['python', 'python'], ['sql'], ['go']])
    assert.throws(() => raw(langs))
  assert.notEqual(raw(undefined)[0].version, profile.version)
  const exposed = publicProfile(profile)
  assert.ok(exposed.capabilities?.r?.inspection)
  assert.ok(exposed.capabilities?.python?.parquet)
  assert.ok(!JSON.stringify(exposed).includes(image))
})

test('filtre les commandes avant ouverture et ne transmet pas les identifiants au kernel', () => {
  const header = { ...base, session: { id, action: 'open' } }
  const inspect = { id, action: 'inspect', cursor: 1 }
  for (const patch of [
    { session: { id: 'courte', action: 'open' } },
    { session: { id, action: 'close' } },
    { session: { id, action: 'start' } },
    { session: { id, action: 'open', cursor: 2 } },
    { session: { ...inspect, cursor: 2 }, source: '🧮' },
    { inputs: { x: 1 }, session: inspect },
    { language: 'sql' },
    { files: [{ name: 'a', size: 12 }] },
  ])
    assert.throws(() => plan({ ...header, ...patch }, [profile]), { problem: 'invalid' })
  assert.deepEqual(plan(header, [profile]).job.stdin, job.stdin)
  assert.deepEqual(JSON.parse(plan({ ...header, session: inspect }, [profile]).job.stdin.toString()), {
    op: 'inspect',
    cursor: 1,
    source: '1',
    language: 'python',
  })
})

function setup(t: TestContext, call: KernelChannel['request'] = async () => json(value)) {
  const close = t.mock.fn(async () => {})
  const opened = t.mock.fn(async () => ({ request: call, close }))
  const sessions = new KernelSessions({
    open: opened,
    ready: async () => true,
    execute: async () => assert.fail(),
  })
  t.after(() => sessions.shutdown())
  const invoke = (action: 'open' | 'run' | 'close', key: string = id) =>
    sessions.handle({ ...request, id: key, action }, job, signal)
  return { sessions, invoke, close, opened }
}

test('une erreur de code conserve la session, une réponse mal formée la détruit', async (t) => {
  let reply = json({ error: 'Erreur de cellule' })
  const { invoke, opened, close, sessions } = setup(t, async () => reply)
  assert.deepEqual(await invoke('open'), { error: 'Erreur de cellule' })
  await assert.rejects(invoke('open'), { problem: 'conflict' })
  await assert.rejects(sessions.handle({ ...request, action: 'run', language: 'r' }, job, signal), {
    problem: 'expired',
  })
  await assert.rejects(sessions.handle({ ...request, action: 'run', version: 'autre' }, job, signal), {
    problem: 'expired',
  })
  reply = json(value)
  assert.deepEqual(await invoke('run'), value)
  assert.equal(opened.mock.callCount(), 1)
  reply = Buffer.from('illisible')
  await assert.rejects(invoke('run'), { problem: 'failure' })
  assert.equal(close.mock.callCount(), 1)
  await assert.rejects(invoke('run'), { problem: 'expired' })
})

test('l’inactivité expire et une session régulièrement utilisée reste bornée', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { invoke, close } = setup(t)
  await invoke('open')
  t.mock.timers.tick(KERNEL_IDLE_MS)
  await assert.rejects(invoke('run'), { problem: 'expired' })
  await invoke('open')
  for (let time = 0; time < KERNEL_LIFETIME_MS; time += KERNEL_IDLE_MS / 2) {
    await invoke('run')
    t.mock.timers.tick(KERNEL_IDLE_MS / 2)
  }
  await assert.rejects(invoke('run'), { problem: 'expired' })
  assert.equal(close.mock.callCount(), 2)
})

test('sérialise les appels par moteur, limite les sessions et interrompt une requête à la fermeture', async (t) => {
  let pending = true
  const { invoke, close, sessions } = setup(t, async (_, abort) => {
    if (pending) {
      pending = false
      await once(abort, 'abort')
      abort.throwIfAborted()
    }
    return json(value)
  })
  const starting = invoke('open')
  await assert.rejects(invoke('run'), { problem: 'busy' })
  await Promise.all([
    invoke('open', randomUUID()),
    invoke('open', randomUUID()),
    invoke('open', randomUUID()),
  ])
  await assert.rejects(invoke('open', randomUUID()), { problem: 'busy' })
  await Promise.all([assert.rejects(starting, { problem: 'expired' }), invoke('close')])
  await sessions.shutdown()
  assert.equal(close.mock.callCount(), 4)
  await assert.rejects(invoke('open'), { problem: 'unavailable' })
})
