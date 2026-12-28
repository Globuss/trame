import { describe, expect, it, vi } from 'vitest'
import { MiB } from '@trame/execution-contract'
import { Session } from '@/lib/session'
import { blank, examples, makeCell } from '@/lib/templates'
import { exportRegistry } from '@/lib/registry-export'
import { compatibleProfiles } from './application/capabilities'
import {
  IsolatedExecution,
  type Calculation,
  type RunnerGateway,
  type RunnerProfile,
} from './application/execution'
import { HttpRunners } from './infrastructure/http'
import { functionNotice } from './profileNotices'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['python', 'javascript', 'typescript'],
  pythonFunctions: true,
  cpus: 1,
  memoryMiB: 768,
  timeoutMs: 30000,
  maxFileMiB: 0,
}
const fn = {
  name: 'total',
  signature: 'total(prix: int, quantite: int = 1) -> int',
  documentation: 'privée',
}
const example = () => examples().find((book) => book.title === 'De Python à TypeScript')!

describe('Fonctions Python dans un profil Podman', () => {
  it('recalcule le carnet de démonstration après la bascule depuis le navigateur, sans transférer ses anciennes sorties', async () => {
    const doc = example()
    const [, tarifs, commande] = doc.cells
    const browser = {
      run: vi.fn(async () => ({ value: 'ancien résultat', stdout: '', functions: [fn] })),
      dispose: vi.fn(),
    }
    const session = new Session(doc, true, browser)
    await session.run(tarifs.id)
    const requests: Calculation[] = []
    const gateway = new HttpRunners(async (_, init) => {
      const body = init!.body as Blob
      const length = new DataView(await body.slice(0, 4).arrayBuffer()).getUint32(0)
      expect(body.size).toBe(4 + length)
      const request = JSON.parse(await body.slice(4).text())
      requests.push(request)
      return Response.json(
        request.language === 'python'
          ? { value: 'données privées', stdout: 'journal privé', functions: [fn] }
          : { value: 600, stdout: '' },
      )
    })
    session.setEnvironment(new IsolatedExecution(profile, gateway))
    expect(browser.dispose).toHaveBeenCalledOnce()
    expect(session.snapshot().results).toEqual({})
    await session.run(commande.id)
    expect(browser.run).toHaveBeenCalledOnce()
    expect(requests.map((r) => r.language)).toEqual(['python', 'typescript'])
    expect(requests[1]).toEqual({
      profile: profile.id,
      version: profile.version,
      language: 'typescript',
      source: commande.source,
      files: [],
      inputs: {},
      pythonBindings: [{ source: tarifs.source, names: { total: 'total' } }],
    })
    expect(session.snapshot().results[commande.id].value).toBe(600)
    expect(session.snapshot().results[tarifs.id].functions).toEqual([fn])
    expect(session.registry.latest(commande.id)).toMatchObject({
      inputs: [{ cellId: tarifs.id, revision: 2 }],
      runner: { id: profile.id, version: profile.version },
    })
    expect(exportRegistry(session.registry)).not.toMatch(/privé|ancien résultat|def total/)
  })

  it('conserve les fonctions d’une session Python Jupyter et appelle TypeScript hors de cette session', async () => {
    const doc = example()
    const [, tarifs, commande] = doc.cells
    const session = new Session(doc)
    const execute = vi.fn<RunnerGateway['execute']>(async (_, job) =>
      job.language === 'python'
        ? { value: null, stdout: '', functions: [fn] }
        : { value: 600, stdout: '' },
    )
    session.setEnvironment(
      new IsolatedExecution(
        {
          ...profile,
          capabilities: { python: { interactive: true, inspection: true, completion: true } },
        },
        { execute, catalog: vi.fn() },
      ),
    )
    session.setInteractive(true)
    await session.run(tarifs.id)
    await session.run(tarifs.id)
    await session.run(commande.id)
    expect(execute.mock.calls.map(([, job]) => job.session?.action)).toEqual(['open', 'run', undefined])
    expect(execute.mock.lastCall?.[1].pythonBindings).toEqual([
      { source: tarifs.source, names: { total: 'total' } },
    ])
    session.release()
  })

  it('permet les appels Python sans profil Rust et guide les anciens profils avant tout envoi', async () => {
    const doc = example()
    const old = { ...profile, pythonFunctions: undefined }
    expect(compatibleProfiles(doc.cells, [old, profile])).toEqual([profile])
    expect(functionNotice(profile)).toContain('fonctions Python autonomes')
    expect(functionNotice(old)).toBe('')
    const execute = vi.fn()
    const session = new Session(doc)
    session.setEnvironment(new IsolatedExecution(old, { execute, catalog: vi.fn() }))
    await expect(session.run()).rejects.toThrow(/commande.*navigateur.*redémarrez/)
    expect(execute).not.toHaveBeenCalled()
  })

  it('groupe les alias par source et distingue les fonctions Python et Rust dans le même appel JavaScript', async () => {
    const both: RunnerProfile = {
      ...profile,
      rustFunctions: true,
      languages: [...profile.languages, 'rust'],
    }
    const execute = vi.fn<RunnerGateway['execute']>(async () => ({
      value: null,
      stdout: '',
      ticket: 'module',
    }))
    const runner = new IsolatedExecution(both, { execute, catalog: vi.fn() })
    const python = {
      language: 'python' as const,
      revision: 1,
      cellId: 'tarifs',
      source: 'def prix(): return 42\ndef taxe(): return 7',
      name: 'prix',
      alias: 'cout',
    }
    const rust = {
      language: 'rust' as const,
      revision: 1,
      cellId: 'rust',
      source: 'pub fn taux() -> i32 { 3 }',
      name: 'taux',
      alias: 'finance.taux',
    }
    await runner.run('rust', rust.source, {})
    await runner.run('javascript', 'cout() + taxe() * finance.taux()', {}, false, [
      python,
      { ...python, name: 'taxe', alias: 'taxe' },
      rust,
    ])
    expect(execute.mock.lastCall?.[1]).toMatchObject({
      pythonBindings: [{ source: python.source, names: { cout: 'prix', taxe: 'taxe' } }],
      rustModules: [{ namespace: 'finance', ticket: 'module', names: ['taux'] }],
    })
    const invoke = (alias: string) =>
      runner.run('javascript', '', { ventes: [] }, false, [rust, { ...python, alias }])
    await expect(invoke('finance')).rejects.toThrow(/module Rust/)
    await expect(invoke('ventes')).rejects.toThrow(/entrées/)
    await expect(
      runner.run('typescript', '', {}, false, [{ ...python, source: 'é'.repeat(MiB + 1) }]),
    ).rejects.toThrow(/2 Mio/)
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('rejette les profils incomplets et les signatures invalides ou hors contexte', async () => {
    const signal = new AbortController().signal
    const job: Calculation = { language: 'python', source: '1', inputs: {}, files: {} }
    const http = new HttpRunners(async () => Response.json({ value: null, stdout: '', functions: [fn] }))
    for (const languages of [['python'], ['typescript']]) {
      const invalid = new HttpRunners(async () =>
        Response.json({ enabled: true, available: true, profiles: [{ ...profile, languages }] }),
      )
      await expect(invalid.catalog(signal)).rejects.toThrow(/incompatible/)
    }
    await expect(http.execute(profile, { ...job, language: 'sql' }, signal)).rejects.toThrow(
      /Signatures/,
    )
    await expect(http.execute({ ...profile, pythonFunctions: undefined }, job, signal)).rejects.toThrow(
      /Signatures/,
    )
    const malformed = new HttpRunners(async () =>
      Response.json({ value: null, stdout: '', functions: [{ ...fn, name: 'parseInt' }] }),
    )
    await expect(malformed.execute(profile, job, signal)).rejects.toThrow(/Signatures/)
  })
})

it('filtre les réponses des runners et accepte les profils antérieurs sans compteurs', async () => {
  const calculation: Calculation = {
    language: 'typescript',
    source: 'prix(1)',
    inputs: {},
    files: {},
    pythonBindings: [{ source: 'def prix(n): return n', names: { prix: 'prix' } }],
  }
  const call = { alias: 'prix', count: 1, arguments: ['number'], result: 'number' }
  function execute(calls?: unknown) {
    const http = new HttpRunners(async () => Response.json({ value: 1, stdout: '', calls }))
    return http.execute(profile, calculation, new AbortController().signal)
  }
  await expect(execute()).resolves.toEqual({ value: 1, stdout: '' })
  await expect(execute([call])).resolves.toMatchObject({ calls: [call] })
  await expect(execute([{ ...call, alias: 'autre' }])).rejects.toThrow(/appels/)
  await expect(execute([{ ...call, result: 'secret' }])).rejects.toThrow(/appels/)
})

describe('Appels sur le kernel Python actif', () => {
  const notebook = example()
  const [, tarifs, commande] = notebook.cells
  const jupyter: RunnerProfile = {
    ...profile,
    id: 'jupyter',
    pythonSessionFunctions: true,
    capabilities: { python: { interactive: true, inspection: true, completion: true } },
  }
  it('ne transmet que les références de session et suit les révisions sans enregistrer ces références', async () => {
    const requests: Calculation[] = []
    const calls = [{ alias: 'total', arguments: ['number', 'number'], result: 'number', count: 1 }]
    const gateway = new HttpRunners(async (_, init) => {
      const request = JSON.parse(await (init!.body as Blob).slice(4).text())
      requests.push(request)
      return Response.json(
        request.language === 'python'
          ? { value: 'résultat privé', stdout: 'journal privé', functions: [fn] }
          : { value: 600, stdout: '', calls },
      )
    })
    const session = new Session(notebook)
    session.setEnvironment(new IsolatedExecution(jupyter, gateway))
    session.setInteractive(true)
    await session.run(commande.id)
    const [producer, caller] = requests
    expect(producer.session?.action).toBe('open')
    expect(producer.publication).toBeDefined()
    expect(caller.pythonSession).toEqual({
      id: producer.session!.id,
      bindings: [{ alias: 'total', name: 'total', publication: producer.publication }],
    })
    expect(JSON.stringify(caller)).not.toMatch(/privé|def total|pythonBindings/)
    expect(session.registry.latest(commande.id)).toMatchObject({
      inputs: [{ cellId: tarifs.id, revision: 1 }],
      calls: [{ ...calls[0], name: 'total', cellId: tarifs.id, revision: 1 }],
    })
    await session.run(tarifs.id)
    await session.run(commande.id)
    expect(requests[2].session).toEqual({ id: producer.session!.id, action: 'run' })
    expect(requests[2].publication).not.toBe(producer.publication)
    expect(requests[3].pythonSession!.bindings[0].publication).toEqual(requests[2].publication)
    const saved = JSON.stringify([
      session.registry.history(),
      session.snapshot().doc,
      exportRegistry(session.registry),
    ])
    expect(saved).not.toContain(producer.session!.id)
    expect(saved).not.toContain(producer.publication)
    expect(saved).not.toContain(requests[2].publication)
    session.release()
  })
  it('refuse une référence sans kernel et ne renvoie jamais le code comme solution de repli', async () => {
    const execute = vi.fn()
    const runner = new IsolatedExecution(jupyter, { execute, catalog: vi.fn() })
    await expect(
      runner.run('javascript', 'total(1)', {}, false, [
        {
          cellId: tarifs.id,
          name: 'total',
          alias: 'total',
          language: 'python',
          revision: 1,
          source: tarifs.source,
          publication: crypto.randomUUID(),
        },
      ]),
    ).rejects.toThrow(/session Python est fermée/)
    expect(execute).not.toHaveBeenCalled()
  })
})

it('retire de la liste les définitions Python remplacées sans effacer leur historique', async () => {
  const first = makeCell('python', 'premier', 'def total(x): return x\ndef prix(): return 1')
  const other = makeCell('python', 'second', 'def total(x): return 2*x')
  const caller = makeCell('typescript', 'essai', 'total(21)', [first.id])
  caller.bindings = [{ cellId: first.id, name: 'total', alias: 'total' }]
  const prix = { name: 'prix', signature: 'prix()', documentation: '' }
  const run = vi.fn(async (_lang: string, source: string) => ({
    publication: crypto.randomUUID(),
    functions: source === first.source ? [fn, prix] : [fn],
    value: null,
    stdout: '',
  }))
  const session = new Session(blank('Redéfinition', [first, other, caller]), false, {
    run,
    dispose: vi.fn(),
  })
  session.setInteractive(true)
  await session.run(first.id)
  await session.run(other.id)
  expect(session.snapshot().results[first.id].functions).toEqual([prix])
  expect(session.registry.latest(first.id)!.functions.map((f) => f.name)).toEqual(['total', 'prix'])
  await expect(session.run(caller.id)).rejects.toThrow(/Définition Python indisponible/)
  expect(run).toHaveBeenCalledTimes(2)
})
