import { describe, expect, it, vi } from 'vitest'
import type { Cell } from '@trame/domain'
import type { KernelResult } from '@trame/kernels'
import { kernelLanguages } from '@trame/execution-contract'
import { exportRegistry } from '@/lib/registry-export'
import { CellFailure } from '@/lib/cellFailure'
import { Session } from '@/lib/session'
import { blank, examples, makeCell } from '@/lib/templates'
import {
  IsolatedExecution,
  type ExecutionPort,
  type RunnerGateway,
  type RunnerProfile,
} from './application/execution'
import { compatibleProfiles, ProfileRequired } from './application/capabilities'
import { HttpRunners } from './infrastructure/http'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Calcul isolé',
  version: 'a'.repeat(64),
  languages: ['python', 'typescript', 'duckdb'],
  timeoutMs: 30000,
  memoryMiB: 512,
  maxFileMiB: 20480,
  cpus: 1,
}

function setup(cells: Cell[] = [], selected = profile) {
  const browser = {
    run: vi.fn<ExecutionPort['run']>(async () => ({ value: 'navigateur', stdout: '' })),
    dispose: vi.fn(),
  }
  const session = new Session(blank('Test', cells), false, browser)
  const execute = vi.fn<RunnerGateway['execute']>(async () => ({ value: 42, stdout: 'sortie privée' }))
  const gateway = {
    catalog: vi.fn(async () => ({ available: true, enabled: true, profiles: [selected] })),
    execute,
  }
  const runner = new IsolatedExecution(selected, gateway)
  return { browser, session, execute, gateway, runner }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('Exécution isolée dans une session', () => {
  it('annule une inspection DuckDB sans interrompre le calcul suivant du profil', async () => {
    const table = makeCell('data', 'ventes', '[{"montant":null}]')
    const control = makeCell(
      'quality',
      'controle',
      JSON.stringify({ kind: 'required', column: 'montant', severity: 'warning' }),
      [table.id],
    )
    const { session, execute, runner, browser } = setup([table, control])
    const verdict = { value: [{ total: 1, anomalies: 1, measure: 0, status: 'warning' }], stdout: '' }
    const waiting = deferred<KernelResult>()
    execute
      .mockResolvedValueOnce(verdict)
      .mockReturnValueOnce(waiting.promise)
      .mockResolvedValueOnce(verdict)
    session.setEnvironment(runner)
    await session.run()
    const result = session.snapshot().results[control.id]
    const pending = session.inspectAnomalies(control.id, result)
    expect(execute.mock.calls[1][1].source).toMatch(/LIMIT 20$/)
    const next = session.run(control.id)
    expect(execute.mock.calls[1][2].aborted).toBe(true)
    waiting.resolve({ value: [{ montant: null }], stdout: '' })
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await next
    expect(session.snapshot().results[control.id].revision).toBe(2)
    expect(browser.run).not.toHaveBeenCalled()
  })

  it('réinitialise les sorties au changement de version et conserve la provenance des calculs', async () => {
    const table = makeCell('data', 'ventes', '[{"montant":42}]')
    const code = makeCell('python', 'total', 'ventes[0]["montant"]', [table.id])
    const { browser, session, execute, gateway, runner } = setup([table, code])
    session.setInteractive(true)
    session.setEnvironment(runner)
    expect(session.snapshot().interactive).toBe(false)
    expect(() => session.setInteractive(true)).toThrow()
    await session.run()
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0][1]).toEqual({
      language: 'python',
      source: code.source,
      inputs: { ventes: [{ montant: 42 }] },
      files: {},
    })
    expect(session.registry.latest(table.id)?.runner).toBeUndefined()
    const provenance = { id: profile.id, version: profile.version }
    expect(session.registry.latest(code.id)?.runner).toEqual(provenance)
    session.capture()
    const updated = { ...profile, version: 'b'.repeat(64) }
    session.setEnvironment(new IsolatedExecution(updated, gateway))
    expect(session.snapshot().environment).toEqual(updated)
    expect(session.snapshot().results).toEqual({})
    expect(session.snapshot().baseline).toBeUndefined()
    await session.run(code.id)
    expect(browser.run).not.toHaveBeenCalled()
    const exported = exportRegistry(session.registry)
    expect(JSON.parse(exported)[0]).toMatchObject({
      cellId: code.id,
      runner: { id: updated.id, version: updated.version },
      inputs: [{ cellId: table.id, revision: 2 }],
    })
    expect(exported + JSON.stringify(session.snapshot().log)).not.toMatch(/montant|sortie privée/)
    expect(session.registry.get(code.id, 1)?.runner).toEqual(provenance)
    session.setEnvironment()
    expect(session.snapshot().results).toEqual({})
    await session.run(code.id)
    expect(browser.run).toHaveBeenCalledTimes(1)
    expect(session.registry.latest(code.id)?.runner).toBeUndefined()
  })

  it('ne retente pas un calcul en navigateur après une erreur du serveur', async () => {
    const cell = makeCell('python', 'calcul', '21 * 2')
    const { browser, session, execute, runner } = setup([cell])
    execute.mockRejectedValueOnce(new Error('Profil indisponible'))
    session.setEnvironment(runner)
    await expect(session.run()).rejects.toThrow()
    expect(session.snapshot().results[cell.id].error).toContain('Profil indisponible')
    expect(session.snapshot().environment).toEqual(profile)
    expect(session.registry.latest(cell.id)).toBeUndefined()
    expect(execute).toHaveBeenCalledTimes(1)
    expect(browser.run).not.toHaveBeenCalled()
  })

  it('annule une exécution et ignore sa réponse tardive, même après une nouvelle exécution', async () => {
    const cell = makeCell('python', 'calcul', '42')
    const { session, execute, runner } = setup([cell])
    const started = deferred<AbortSignal>()
    const late = deferred<KernelResult>()
    execute.mockImplementationOnce(async (_profile, _request, signal) => {
      started.resolve(signal)
      return late.promise
    })
    session.setEnvironment(runner)
    const pending = session.run()
    const signal = await started.promise
    expect(() => session.setEnvironment()).toThrow()
    await expect(runner.run('python', '1', {})).rejects.toThrow(/en cours/)
    session.stop()
    expect(signal.aborted).toBe(true)
    expect(session.snapshot().running).toBeUndefined()
    await session.run()
    late.resolve({ value: -1, stdout: '' })
    await pending
    expect(session.snapshot().results[cell.id].value).toBe(42)
    expect(session.registry.history(cell.id)).toHaveLength(1)
  })

  it.each(['langage absent', 'liaison Python'])(
    'bloque tout le plan avant le premier envoi pour %s',
    async (cause) => {
      const source = makeCell('python', 'calcul', 'def total(): return 42')
      const call = makeCell('typescript', 'appel', 'total()', [source.id])
      if (cause === 'liaison Python')
        call.bindings = [{ cellId: source.id, name: 'total', alias: 'total' }]
      const selected: RunnerProfile =
        cause === 'langage absent' ? { ...profile, languages: ['python'] } : profile
      const { session, browser, execute, runner } = setup([source, call], selected)
      session.setEnvironment(runner)
      await expect(session.run()).rejects.toThrow()
      expect(execute).not.toHaveBeenCalled()
      expect(browser.run).not.toHaveBeenCalled()
      expect(session.snapshot().running).toBeUndefined()
      expect(session.registry.history()).toEqual([])
      await session.run(source.id)
      expect(execute).toHaveBeenCalledTimes(1)
    },
  )

  it('ne transmet pas un fichier local quand on modifie le style du graphique sous Podman', async () => {
    const data: Cell = { ...makeCell('data', 'achats', ''), parquet: true }
    const sql = makeCell('sql', 'total', 'SELECT * FROM achats', [data.id])
    sql.engine = 'duckdb'
    const chart = makeCell('chart', 'graphique', '{}', [sql.id])
    const { session, browser, execute, runner } = setup([data, sql, chart])
    browser.run.mockResolvedValueOnce({ value: [{ prix: 7 }], stdout: '' })
    await session.attachFile(data, new File(['PAR1....PAR1'], 'local.parquet'), 0)
    session.setEnvironment(runner)
    await expect(session.previewChart(chart.id)).rejects.toThrow(/Exécutez la source/)
    expect(execute).not.toHaveBeenCalled()
  })

  it('envoie une pièce Parquet uniquement à son aperçu et à la requête DuckDB qui la déclare', async () => {
    const data: Cell = { ...makeCell('data', 'achats', ''), parquet: true }
    const sql = makeCell('sql', 'total', 'SELECT SUM(prix) AS total FROM achats', [data.id])
    sql.engine = 'duckdb'
    const { session, execute, runner } = setup([data, sql])
    session.setEnvironment(runner)
    const file = new File(['PAR1....PAR1'], 'nom-prive.parquet')
    execute.mockResolvedValueOnce({ value: [{ prix: 7 }], stdout: '' })
    expect(await session.attachFile(data, file, 0)).toBe(true)
    await session.run(sql.id)
    expect(execute.mock.calls.map(([, request]) => request.files)).toEqual([
      { source_parquet: file },
      { achats: file },
    ])
    expect(execute.mock.calls[1][1].language).toBe('duckdb')
    expect(execute.mock.calls[1][1].inputs).toEqual({})
    expect(session.registry.latest(data.id)?.runner?.id).toBe(profile.id)
    expect(exportRegistry(session.registry) + JSON.stringify(session.snapshot().log)).not.toContain(
      file.name,
    )
  })
})

describe('Limites du profil Podman', () => {
  it('vérifie le volume cumulé en octets au-delà de 4 Gio et le nombre de pièces avant tout envoi', async () => {
    const { runner, execute } = setup()
    // Seule la taille déclarée intervient dans ce test. Aucun grand Blob n’est créé.
    const large = new File([], 'grand.parquet')
    Object.defineProperty(large, 'size', { value: 20 * 1024 ** 3 })
    const small = new File(['PAR1....PAR1'], 'petit.parquet')
    const run = (files: Record<string, File>) => runner.run('duckdb', 'SELECT 1', {}, false, [], files)
    await expect(run({ large, small })).rejects.toThrow(/Limite/)
    await expect(
      run(Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['f' + i, small]))),
    ).rejects.toThrow(/Limite/)
    await expect(runner.run('python', '', {}, false, [], { small })).rejects.toThrow(/DuckDB/)
    expect(execute).not.toHaveBeenCalled()
    await run({ large })
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('refuse les modes incompatibles même en appel direct', async () => {
    const { runner, execute } = setup()
    await expect(runner.run('javascript', '42', {})).rejects.toThrow()
    await expect(runner.run('python', '42', {}, true)).rejects.toThrow()
    await expect(
      runner.run('typescript', 'total()', {}, false, [
        {
          language: 'python',
          revision: 1,
          cellId: 'source',
          alias: 'total',
          name: 'total',
          source: 'def total(): return 42',
        },
      ]),
    ).rejects.toThrow()
    expect(execute).not.toHaveBeenCalled()
  })
})

describe('Transport HTTP local injecté', () => {
  const signal = new AbortController().signal
  const calculation = { language: 'duckdb' as const, source: 'SELECT 1', inputs: {}, files: {} }
  it('consulte le catalogue à la même origine et refuse les réponses invalides', async () => {
    const catalog = { enabled: true, available: true, profiles: [profile] }
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(catalog))
      .mockResolvedValueOnce(Response.json({ profiles: {} }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    const http = new HttpRunners(request)
    expect(await http.catalog(signal)).toEqual(catalog)
    expect(request).toHaveBeenCalledWith('/api/runners', {
      signal,
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
    await expect(http.catalog(signal)).rejects.toThrow()
    await expect(http.catalog(signal)).rejects.toThrow()
  })

  it('annule la requête HTTP et rejette sa réponse tardive même si le transport ignore le signal', async () => {
    const late = deferred<Response>()
    const started = deferred<void>()
    const request = vi.fn<typeof fetch>(() => {
      started.resolve()
      return late.promise
    })
    const runner = new IsolatedExecution(profile, new HttpRunners(request))
    const pending = runner.run('python', '42', {})
    await started.promise
    const sentSignal = request.mock.calls[0][1]?.signal
    runner.dispose()
    expect(sentSignal?.aborted).toBe(true)
    late.resolve(Response.json({ value: 42, stdout: '' }))
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('encode une longueur UTF-8 big-endian et les pièces dans l’ordre sans nom de fichier ni lecture intégrale', async () => {
    const first = new File(['PAR1...aPAR1'], 'confidentiel.parquet')
    const second = new File(['PAR1...bcPAR1'], 'autre.parquet')
    const read = vi.spyOn(first, 'arrayBuffer')
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ value: [{ n: 2 }], stdout: '' }))
    const http = new HttpRunners(request)
    const source = "SELECT * FROM achats WHERE nom = 'été'"
    const inputs = { seuil: [{ value: 2 }] }
    expect(
      await http.execute(
        profile,
        { ...calculation, source, inputs, files: { achats: first, archive: second } },
        signal,
      ),
    ).toEqual({ value: [{ n: 2 }], stdout: '' })
    const [url, options] = request.mock.calls[0]
    expect(url).toBe('/api/runners/run')
    expect(options?.signal).toBe(signal)
    expect(options).toMatchObject({
      method: 'POST',
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
    })
    expect(new Headers(options?.headers).get('x-trame-run')).toBe('1')
    const body = options?.body
    if (!(body instanceof Blob)) throw new Error('Un corps binaire était attendu.')
    expect(read).not.toHaveBeenCalled()
    expect(body.type).toBe('application/octet-stream')
    const length = new DataView(await body.slice(0, 4).arrayBuffer()).getUint32(0, false)
    const text = await body.slice(4, 4 + length).text()
    expect(length).toBe(new TextEncoder().encode(text).length)
    expect(text).not.toContain('.parquet')
    expect(JSON.parse(text)).toEqual({
      profile: profile.id,
      version: profile.version,
      language: 'duckdb',
      source,
      inputs,
      files: [
        { name: 'achats', size: first.size },
        { name: 'archive', size: second.size },
      ],
    })
    expect(await body.slice(4 + length).text()).toBe('PAR1...aPAR1PAR1...bcPAR1')
  })

  it('accepte les calculs sans fichier pour chaque moteur', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ value: null, stdout: 'ok' }))
    const http = new HttpRunners(request)
    for (const language of kernelLanguages) {
      await expect(
        http.execute({ ...profile, languages: [language] }, { ...calculation, language }, signal),
      ).resolves.toEqual({ value: null, stdout: 'ok' })
    }
    expect(request).toHaveBeenCalledTimes(kernelLanguages.length)
  })

  it('ne transmet pas une source trop longue ou une pièce ambiguë', async () => {
    const request = vi.fn<typeof fetch>()
    const http = new HttpRunners(request)
    await expect(
      http.execute(profile, { ...calculation, source: 'é'.repeat(1024 ** 2 + 1) }, signal),
    ).rejects.toThrow()
    await expect(
      http.execute(
        profile,
        {
          ...calculation,
          inputs: { achats: [] },
          files: { achats: new File([], 'test.parquet') },
        },
        signal,
      ),
    ).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
  })

  it('distingue les erreurs HTTP, les erreurs de calcul, les réponses incomplètes et les plafonds', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ message: 'Profil modifié' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ error: 'Requête incorrecte' }))
      .mockResolvedValueOnce(new Response('invalide'))
      .mockResolvedValueOnce(Response.json({ stdout: '' }))
      .mockResolvedValueOnce(Response.json({ value: 42, stdout: 'é'.repeat(32769) }))
      .mockResolvedValueOnce(Response.json({ value: 'a'.repeat(2 * 1024 ** 2), stdout: '' }))
    const http = new HttpRunners(request)
    const run = () => http.execute(profile, calculation, signal)
    await expect(run()).rejects.toThrow(/Profil modifié/)
    await expect(run()).rejects.toThrow(/Requête incorrecte/)
    await expect(run()).rejects.toThrow(/invalide/)
    await expect(run()).rejects.toThrow(/invalide/)
    await expect(run()).rejects.toThrow(/64 Kio/)
    await expect(run()).rejects.toThrow(/2 Mio/)
  })
})

describe('Un carnet Rust', () => {
  it('propose le premier profil couvrant tout le carnet, y compris les sources Python', () => {
    const doc = examples().find((book) => book.cells.some((cell) => cell.type === 'rust'))!
    const all: RunnerProfile = { ...profile, languages: ['rust', 'python', 'typescript'] }
    expect(compatibleProfiles(doc.cells, [{ ...profile, languages: ['rust'] }, all])).toEqual([all])
    expect(compatibleProfiles(doc.cells, [profile])).toEqual([])
  })
  it('refuse le plan entier avant le premier calcul en navigateur', async () => {
    const doc = examples().find((book) => book.cells.some((cell) => cell.type === 'rust'))!
    const { session, browser } = setup(doc.cells)
    const chart = doc.cells.find((cell) => cell.type === 'chart')!
    await expect(session.run(chart.id)).rejects.toThrow(/environnement Podman/)
    expect(browser.run).not.toHaveBeenCalled()
    expect(session.snapshot().results).toEqual({})
  })
  it('demande le profil pour la seule chaîne du calcul et laisse SQL disponible en navigateur', async () => {
    const source = makeCell('python', 'source', '21')
    const rust = makeCell('rust', 'calcul', 'inputs["source"].clone()', [source.id])
    const sql = makeCell('sql', 'verification', 'SELECT 1')
    const { session, browser } = setup([rust, sql, source])
    const error = await session.run(rust.id).catch((e) => e)
    expect(error).toBeInstanceOf(ProfileRequired)
    expect(error.ids).toEqual([source.id, rust.id])
    expect(browser.run).not.toHaveBeenCalled()
    await session.run(sql.id)
    expect(browser.run).toHaveBeenCalledTimes(1)
    expect(session.snapshot().environment).toBeUndefined()
  })

  it('localise l’erreur de compilation dans la dépendance et écarte le détail de la notification et du journal', async () => {
    const rust = makeCell('rust', 'calcul', 'let n = ;')
    const total = makeCell('typescript', 'total', 'calcul * 2', [rust.id])
    const { session, execute, runner } = setup([total, rust], {
      ...profile,
      languages: ['rust', 'typescript'],
    })
    const detail =
      'Compilation Rust impossible. ligne 1, colonne 9 error: expected expression, found information-privée'
    execute.mockRejectedValueOnce(new Error(detail))
    session.setEnvironment(runner)
    const error = await session.run(total.id).catch((e) => e)
    expect(error).toBeInstanceOf(CellFailure)
    expect(error.cellId).toBe(rust.id)
    expect(error.message).toContain('Compilation Rust impossible dans « calcul »')
    expect(error.diagnostic.hint).toMatch(/Ligne 1, colonne 9.*expression/)
    expect(JSON.stringify([error, error.message, session.snapshot().log])).not.toContain(
      'information-privée',
    )
    expect(session.snapshot().results[rust.id].error).toBe(detail)
    expect(execute).toHaveBeenCalledOnce()
    session.dispatch({ type: 'update', id: rust.id, patch: { source: '21' } })
    expect(session.snapshot().results[rust.id]).toBeUndefined()
    await session.run(total.id)
    expect(session.snapshot().results[total.id].value).toBe(42)
  })

  it('passe les valeurs nommées à TypeScript et garde les compilations privées au profil', async () => {
    const input = makeCell('python', 'nombre', '21')
    const rust = makeCell('rust', 'calcul', 'inputs["nombre"].clone()', [input.id])
    const ts = makeCell('typescript', 'total', 'calcul * 2', [rust.id])
    const { session, execute, runner } = setup([ts, rust, input], {
      ...profile,
      languages: ['rust', 'python', 'typescript'],
    })
    session.setEnvironment(runner)
    execute.mockImplementation(async (_, job) =>
      job.language === 'rust'
        ? { value: 21, stdout: 'journal', ticket: 'compilation-locale' }
        : { value: job.language === 'python' ? 21 : 42, stdout: '' },
    )
    await session.run(ts.id)
    expect(execute.mock.calls.map(([, job]) => job.inputs)).toEqual([{}, { nombre: 21 }, { calcul: 21 }])
    expect(JSON.stringify(session.snapshot()) + exportRegistry(session.registry)).not.toContain(
      'compilation-locale',
    )
    await session.run(rust.id)
    expect(execute.mock.lastCall?.[1].ticket).toBe('compilation-locale')
    await runner.run('rust', '42', {})
    expect(execute.mock.lastCall?.[1].ticket).toBeUndefined()
    session.clear()
    await session.run(rust.id)
    expect(execute.mock.lastCall?.[1].ticket).toBeUndefined()
  })
  it('distingue une API absente, une réponse incorrecte et une déconnexion', async () => {
    const gateway = new HttpRunners(
      vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
        .mockResolvedValueOnce(new Response('<html>'))
        .mockRejectedValueOnce(new TypeError('fetch failed')),
    )
    const signal = new AbortController().signal
    await expect(gateway.catalog(signal)).rejects.toThrow(/ne propose pas l’API/)
    await expect(gateway.catalog(signal)).rejects.toThrow(/incompatible/)
    await expect(gateway.catalog(signal)).rejects.toThrow(/Connexion/)
  })
})
