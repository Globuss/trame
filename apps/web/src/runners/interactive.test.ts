import { describe, expect, it, vi } from 'vitest'
import { exportRegistry } from '@/lib/registry-export'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { ProfileRequired } from './application/capabilities'
import {
  IsolatedExecution,
  RunnerRequestError,
  type RunnerGateway,
  type RunnerProfile,
} from './application/execution'
import { HttpRunners } from './infrastructure/http'

const features = { interactive: true, inspection: true, completion: true }
const profile: RunnerProfile = {
  id: 'local',
  label: 'Local',
  version: 'a'.repeat(64),
  languages: ['python', 'r', 'typescript', 'sql'],
  capabilities: { python: features, r: { ...features, inspection: false } },
  timeoutMs: 30000,
  memoryMiB: 768,
  maxFileMiB: 0,
  cpus: 1,
}

function open() {
  const first = makeCell('python', 'calcul', 'x = 21')
  const second = makeCell('python', 'suite', '2 * x')
  const r = makeCell('r', 'total', 'sum(suite)', [second.id])
  const ts = makeCell('typescript', 'suite_ts', 'total + 1', [r.id])
  const browser = { run: vi.fn(), dispose: vi.fn() }
  const session = new Session(blank('Tests', [first, second, r, ts]), false, browser)
  const execute = vi.fn<RunnerGateway['execute']>().mockResolvedValue({ value: 42, stdout: '' })
  const runner = new IsolatedExecution(profile, { execute, catalog: vi.fn() })
  const calls = () => execute.mock.calls.map(([, request]) => request)
  return { session, execute, calls, runner, first, second, r, ts, browser }
}

describe('Moteurs interactifs du profil Podman', () => {
  it('exige un profil compatible pour R et garde le mode reproductible par défaut', async () => {
    const { session, browser, runner, calls, r } = open()
    await expect(session.run(r.id)).rejects.toBeInstanceOf(ProfileRequired)
    expect(browser.run).not.toHaveBeenCalled()
    session.setEnvironment(runner)
    await session.run(r.id)
    expect(calls().map(({ language }) => language)).toEqual(['python', 'r'])
    expect(calls().every((job) => !job.session)).toBe(true)
    expect(session.registry.latest(r.id)?.interactive).toBe(false)
  })

  it('partage uniquement la mémoire du même moteur et ferme chaque session à la sortie', async () => {
    const { session, runner, calls, first, ts } = open()
    session.setEnvironment(runner)
    session.setInteractive(true)
    await session.run(first.id)
    await session.run(ts.id)
    const [python, next, r, tsCall] = calls()
    expect(python.session).toEqual({ action: 'open', id: expect.any(String) })
    expect(next.session).toEqual({ action: 'run', id: python.session!.id })
    expect(r.session?.action).toBe('open')
    expect(r.session?.id).not.toEqual(python.session?.id)
    expect(r.inputs).toEqual({ suite: 42 })
    expect(tsCall.session).toBeUndefined()
    expect(tsCall.inputs).toEqual({ total: 42 })
    expect(session.registry.latest(first.id)?.interactive).toBe(true)
    expect(session.registry.latest(ts.id)?.interactive).toBe(false)
    const traces = exportRegistry(session.registry) + JSON.stringify(session.snapshot())
    expect(traces).not.toContain(python.session!.id)
    expect(traces).not.toContain(r.session!.id)
    session.release()
    expect(calls().slice(4)).toEqual(
      [python, r].map(({ language, session }) => ({
        language,
        session: { action: 'close', id: session!.id },
        source: '',
        inputs: {},
        files: {},
      })),
    )
  })

  it('repart de zéro sur une relance explicite après expiration, sans répétition automatique', async () => {
    const { session, runner, first, second, calls, execute, browser } = open()
    session.setEnvironment(runner)
    session.setInteractive(true)
    await session.run(first.id)
    execute.mockRejectedValueOnce(new RunnerRequestError(410, 'Expiré'))
    await expect(session.run(second.id)).rejects.toThrow(/Session interactive expirée/)
    expect(session.snapshot().results[second.id].diagnostic?.hint).toContain('Tout exécuter')
    expect(calls()).toHaveLength(2)
    expect(browser.run).not.toHaveBeenCalled()
    await session.run()
    expect(
      calls()
        .slice(2, 4)
        .map(({ session }) => session?.action),
    ).toEqual(['close', 'open'])
    expect(calls()[3].session?.id).not.toBe(calls()[0].session?.id)
  })

  it('conserve le même noyau après une erreur de code dès la première cellule', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ error: 'NameError: y' }))
      .mockResolvedValueOnce(Response.json({ value: 21, stdout: '' }))
    const runner = new IsolatedExecution(profile, new HttpRunners(request))
    await expect(runner.run('python', 'x = 21\ny', {}, true)).rejects.toThrow(/NameError/)
    expect(await runner.run('python', 'x', {}, true)).toEqual({ value: 21, stdout: '' })
    const [first, next] = await Promise.all(
      request.mock.calls.map(async ([, options]) => {
        const body = options!.body as Blob
        return JSON.parse(await body.slice(4).text()).session
      }),
    )
    expect(first).toEqual({ action: 'open', id: expect.any(String) })
    expect(next).toEqual({ action: 'run', id: first.id })
  })

  it('ne sollicite qu’un noyau actif et laisse le calcul finir sans requête concurrente', async () => {
    const { session, runner, calls, first, second, execute, r } = open()
    session.setEnvironment(runner)
    session.setInteractive(true)
    expect(await session.queryKernel('python', 'complete', 'x', 1)).toBeUndefined()
    expect(calls()).toHaveLength(0)
    await session.run(first.id)
    let finish!: () => void
    execute.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ value: ['x'], stdout: '' })
      }),
    )
    const response = session.queryKernel('python', 'complete', 'x', 1)
    const pending = session.run(second.id)
    expect(calls()[1].session).toEqual({ id: calls()[0].session!.id, action: 'complete', cursor: 1 })
    expect(calls()).toHaveLength(2)
    expect(await session.queryKernel('python', 'inspect', 'x', 1)).toBeUndefined()
    finish()
    await expect(response).resolves.toEqual(['x'])
    await pending
    expect(calls()[2].session?.action).toBe('run')
    await session.run(r.id)
    expect(await session.queryKernel('r', 'inspect', 'sum', 3)).toBeUndefined()
    expect(calls()).toHaveLength(4)
  })

  it('refuse un catalogue qui déclare une capacité invalide', async () => {
    const broken = { ...profile, capabilities: { python: { ...features, interactive: 'false' } } }
    const gateway = new HttpRunners(async () =>
      Response.json({ available: true, enabled: true, profiles: [broken] }),
    )
    await expect(gateway.catalog(new AbortController().signal)).rejects.toThrow(/incompatible/)
  })

  it('ignore l’aide tardive d’un carnet déjà fermé et ouvre une nouvelle session distincte', async () => {
    const { session, runner, first, calls, execute } = open()
    session.setEnvironment(runner)
    session.setInteractive(true)
    await session.run(first.id)
    let finish!: () => void
    execute.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ value: 'Aide confidentielle', stdout: '' })
      }),
    )
    const response = session.queryKernel('python', 'inspect', 'x', 1)
    session.release()
    session.setInteractive(true)
    await session.run(first.id)
    finish()
    expect(await response).toBeUndefined()
    expect(calls().map(({ session }) => session?.action)).toEqual(['open', 'inspect', 'close', 'open'])
    expect(calls()[3].session!.id).not.toBe(calls()[0].session!.id)
  })
})
