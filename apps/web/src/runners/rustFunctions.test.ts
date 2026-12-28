import { describe, expect, it, vi } from 'vitest'
import { applyCommand, parseNotebook, serializeNotebook } from '@trame/domain'
import { Session } from '@/lib/session'
import { examples, makeCell } from '@/lib/templates'
import { exportRegistry } from '@/lib/registry-export'
import { exportJupyter, importJupyter } from '@/lib/jupyter'
import { compatibleProfiles, ProfileRequired } from './application/capabilities'
import { IsolatedExecution, type RunnerGateway, type RunnerProfile } from './application/execution'
import { HttpRunners } from './infrastructure/http'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['rust', 'javascript', 'typescript'],
  rustFunctions: true,
  timeoutMs: 30000,
  memoryMiB: 768,
  cpus: 1,
  maxFileMiB: 0,
}
const fn = {
  name: 'moyenne',
  signature: 'moyenne(montants: &[f64]) -> f64',
  documentation: '',
  params: ['&[f64]'],
  returns: 'f64',
}
const ticket = 'ticket-confidentiel'

function scenario() {
  const doc = examples().find((book) => book.title === 'De Rust à TypeScript')!
  const [, rust, ts] = doc.cells
  const execute = vi.fn<RunnerGateway['execute']>(async (_, job) =>
    job.language === 'rust'
      ? {
          value: 'ne pas transmettre',
          stdout: 'journal',
          functions: job.source === rust.source ? [fn] : [],
          ticket,
        }
      : { value: 30, stdout: '' },
  )
  const session = new Session(doc)
  const runner = new IsolatedExecution(profile, { execute, catalog: vi.fn() })
  session.setEnvironment(runner)
  return { doc, rust, ts, execute, session, runner }
}

describe('Fonctions Rust dans une cellule JavaScript ou TypeScript', () => {
  it('redemande un profil pour un appel Rust sans rejouer la cellule ou effacer sa valeur', async () => {
    const { session, rust, ts, runner, execute } = scenario()
    const old = { ...profile, version: 'b'.repeat(64), rustFunctions: undefined }
    const run = vi.fn(async () => ({ value: 42, stdout: '' }))
    const dispose = vi.fn()
    session.setEnvironment({ profile: old, run, dispose })
    await session.run(rust.id)
    const before = session.snapshot()
    const error = await session.run(ts.id).catch((e) => e)
    expect(error).toBeInstanceOf(ProfileRequired)
    expect(error.ids).toEqual([rust.id, ts.id])
    expect(run).toHaveBeenCalledOnce()
    expect(session.snapshot()).toBe(before)
    expect(dispose).not.toHaveBeenCalled()
    expect(execute).not.toHaveBeenCalled()
    // Même identifiant, nouveau catalogue après le redémarrage du serveur.
    session.setEnvironment(runner)
    expect(dispose).toHaveBeenCalledOnce()
    await session.run(ts.id)
    expect(execute.mock.calls.map(([, job]) => job.language)).toEqual(['rust', 'typescript'])
    expect(session.snapshot().results[ts.id].value).toBe(30)
  })

  it('propose un autre environnement avant tout envoi si le moteur Rust manque aussi', async () => {
    const { session, rust, ts } = scenario()
    const run = vi.fn()
    session.setEnvironment({
      profile: {
        ...profile,
        languages: ['typescript'],
        version: 'c'.repeat(64),
        rustFunctions: undefined,
      },
      run,
      dispose: vi.fn(),
    })
    await expect(session.run()).rejects.toMatchObject({ ids: [rust.id, ts.id] })
    expect(run).not.toHaveBeenCalled()
  })

  it('conserve les fonctions liées dans les formats de carnet et leur provenance dans le registre', async () => {
    const { doc, ts, rust, execute, session } = scenario()
    expect(compatibleProfiles(doc.cells, [profile, { ...profile, rustFunctions: undefined }])).toEqual([
      profile,
    ])
    await session.run(ts.id)
    expect(execute.mock.calls.map(([, job]) => job.language)).toEqual(['rust', 'typescript'])
    expect(execute.mock.lastCall?.[1]).toEqual({
      source: ts.source,
      language: 'typescript',
      inputs: {},
      files: {},
      rustModules: [{ namespace: 'ventes', names: ['moyenne'], ticket }],
    })
    expect(session.registry.latest(ts.id)?.inputs).toEqual([{ cellId: rust.id, revision: 1 }])
    await session.run(ts.id)
    expect(execute).toHaveBeenCalledTimes(3)
    const snapshot = session.snapshot()
    expect(JSON.stringify(snapshot) + exportRegistry(session.registry)).not.toContain(ticket)
    expect(parseNotebook(serializeNotebook(doc))).toEqual(doc)
    expect(importJupyter(exportJupyter(doc), 'essai.ipynb').doc).toEqual(doc)
    session.dispatch({ type: 'update', id: rust.id, patch: { source: 'fn moyenne() -> i32 { 4 }' } })
    expect(session.snapshot().results[ts.id].stale).toBe(true)
    await expect(session.run(ts.id)).rejects.toThrow()
    expect(execute).toHaveBeenCalledTimes(4)
    expect(execute.mock.lastCall?.[1].ticket).toBeUndefined()
    expect(session.snapshot().results[ts.id].error).toMatch(/plus disponible/)
  })

  it('groupe les appels par cellule, efface les modules à la fermeture et ne rejoue jamais la cellule Rust implicitement', async () => {
    const { runner, execute, rust } = scenario()
    const links = ['moyenne', 'total'].map((name) => ({
      name,
      cellId: rust.id,
      language: 'rust' as const,
      revision: 1,
      alias: 'ventes.' + name,
      source: rust.source,
    }))
    await runner.run('rust', rust.source, {})
    await runner.run('javascript', 'ventes.total([4])', {}, false, links)
    expect(execute.mock.lastCall?.[1].rustModules).toEqual([
      { namespace: 'ventes', names: ['moyenne', 'total'], ticket },
    ])
    runner.dispose()
    await expect(runner.run('javascript', 'ventes.total([4])', {}, false, links)).rejects.toThrow(
      /module Rust/,
    )
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('accepte les renommages sans casser le code et refuse les alias incompatibles', () => {
    const { doc, rust, ts } = scenario()
    const renamed = applyCommand(doc, {
      type: 'update',
      id: rust.id,
      patch: { name: 'nouveau' },
    }).notebook
    expect(renamed.cells.at(-1)?.bindings).toEqual(ts.bindings)
    for (const alias of [
      'moyenne',
      'ventes.autre',
      'ventes.a.b',
      'console.moyenne',
      '__proto__.moyenne',
    ]) {
      const bindings = [{ ...ts.bindings![0], alias }]
      expect(() => applyCommand(doc, { type: 'update', id: ts.id, patch: { bindings } })).toThrow()
    }
    const collision = makeCell('data', 'ventes', '[]')
    const withData = applyCommand(renamed, { type: 'insert', index: 0, cell: collision }).notebook
    expect(() =>
      applyCommand(withData, {
        type: 'update',
        id: ts.id,
        patch: { dependsOn: [rust.id, collision.id] },
      }),
    ).toThrow()
    const converted = applyCommand(doc, {
      type: 'convert',
      id: rust.id,
      to: 'python',
      source: '1',
      dependsOn: [],
    }).notebook
    expect(converted.cells.at(-1)?.bindings).toBeUndefined()
    expect(converted.cells.at(-1)?.dependsOn).toEqual([])
  })

  it('ne transmet que le ticket et les noms choisis, sans réexpédier la source Rust', async () => {
    const bodies: Record<string, unknown>[] = []
    const gateway = new HttpRunners(async (_, init) => {
      const buffer = await (init!.body as Blob).arrayBuffer()
      const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4)))
      bodies.push(meta)
      return Response.json(
        meta.language === 'rust'
          ? { value: null, stdout: '', functions: [fn], ticket }
          : { value: 30, stdout: '' },
      )
    })
    const { session, ts } = scenario()
    session.setEnvironment()
    session.setEnvironment(new IsolatedExecution(profile, gateway))
    await session.run(ts.id)
    expect(bodies[1].rustModules).toEqual([{ namespace: 'ventes', names: ['moyenne'], ticket }])
    expect(JSON.stringify(bodies[1])).not.toContain('pub fn')
    expect(session.snapshot().results[ts.id].value).toBe(30)
  })
})
