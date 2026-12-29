import { describe, expect, it, vi } from 'vitest'
import { defaultParameter, type Cell } from '@trame/domain'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import type { ExecutionPort, RunnerProfile } from '@/runners/application/execution'
import { blank, makeCell } from './templates'
import { Session } from './session'

const profile: RunnerProfile = {
  id: 'jupyter',
  label: 'Jupyter',
  version: 'a'.repeat(64),
  languages: ['python', 'duckdb'],
  capabilities: { python: { interactive: true, inspection: true, completion: true, parquet: true } },
  csvFiles: true,
  materializeViews: true,
  cpus: 1,
  memoryMiB: 512,
  maxFileMiB: 256,
  timeoutMs: 3000,
}

function open(...cells: Cell[]) {
  const run = vi.fn<ExecutionPort['run']>(async () => ({ value: [{ extrait: 1 }], stdout: '' }))
  const runWithRelation = vi.fn<NonNullable<ExecutionPort['runWithRelation']>>(async () => ({
    value: 246,
    stdout: '',
  }))
  const session = new Session(blank('Relations', cells))
  session.setEnvironment({ profile, run, runWithRelation, dispose() {} })
  return { session, run, runWithRelation }
}

function view(name: string, source: string, ...dependencies: Cell[]): Cell {
  return {
    ...makeCell(
      'sql',
      name,
      source,
      dependencies.map((c) => c.id),
    ),
    engine: 'duckdb',
    view: true,
  }
}

function parameter(name: string, value: number) {
  return makeCell('parameter', name, JSON.stringify({ ...defaultParameter('number'), value }))
}

describe('Une vue complète dans une cellule Python reproductible', () => {
  it('sépare les entrées de la vue et de Python, y compris derrière un aperçu automatique', async () => {
    const raw: Cell = { ...makeCell('data', 'source_csv', ''), delimited: 'csv' }
    const threshold = parameter('seuil', 25)
    const intermediate = { ...view('prix', 'SELECT montant FROM source_csv', raw), view: undefined }
    const projection = view(
      'ventes',
      'SELECT montant FROM prix WHERE montant > (SELECT value FROM seuil) LIMIT 12345;',
      intermediate,
      threshold,
    )
    const factor = parameter('facteur', 2)
    const python = makeCell('python', 'calcul', 'ventes.count("*").fetchone()[0] * facteur', [
      projection.id,
      factor.id,
    ])
    const { session, run, runWithRelation } = open(
      raw,
      threshold,
      intermediate,
      projection,
      factor,
      python,
    )
    const file = new File(['montant,nom\n10,privé\n', '27,privé\n'.repeat(123)], 'ventes.csv')
    await session.attachFile(raw, file, 0)
    run.mockResolvedValueOnce({ value: [{ montant: 10 }], stdout: '', truncated: true })
    await session.run(python.id)

    expect(runWithRelation).toHaveBeenCalledOnce()
    const [source, inputs, relation, files] = runWithRelation.mock.calls[0]
    expect(source).toBe(python.source)
    expect(inputs).toEqual({ facteur: 2 })
    expect(relation.name).toBe('ventes')
    expect(relation.inputs).toEqual({ seuil: [{ value: 25 }] })
    expect(files).toEqual({ source_csv: file })
    expect(relation.source).toMatch(
      /CREATE TEMP VIEW "prix"[\s\S]+CREATE TEMP VIEW "ventes"[\s\S]+LIMIT 12345[\s\S]+SELECT \* FROM "ventes"$/,
    )
    expect(relation.source).not.toContain('LIMIT 50')
    // Vérifier le SQL réellement transmis au producteur. Le filtre doit s’appliquer
    // aux 124 lignes du fichier et le champ exclu ne doit pas parvenir à Python.
    vi.stubGlobal('Worker', DuckWorker)
    try {
      const { value } = await runDuckDB(relation.source, relation.inputs, files)
      expect(value).toEqual(Array.from({ length: 123 }, () => ({ montant: 27 })))
    } finally {
      vi.unstubAllGlobals()
    }
    expect(session.registry.latest(python.id)?.inputs).toEqual([
      { cellId: projection.id, revision: 1 },
      { cellId: factor.id, revision: 1 },
    ])
    expect(session.registry.latest(projection.id)?.inputs).toEqual([
      { cellId: intermediate.id, revision: 1 },
      { cellId: threshold.id, revision: 1 },
    ])
    expect(session.snapshot().results[python.id].value).toBe(246)
  }, 20_000)

  it('résout une référence figée sans lire la version courante ni rejouer l’aperçu', async () => {
    const data = makeCell('data', 'ventes', '[{"montant":14}]')
    const initial = view('origine', 'SELECT * FROM ventes', data)
    const python = makeCell('python', 'calcul', 'origine.fetchall()', [initial.id])
    const { session, run, runWithRelation } = open(data, initial, python)
    await session.run(data.id)
    session.dispatch({ type: 'update', id: initial.id, patch: { source: 'SELECT * FROM ventes@v1' } })
    session.dispatch({ type: 'update', id: data.id, patch: { source: '[{"montant":42}]' } })
    await session.run(data.id)
    await session.run(initial.id)
    await session.run(python.id)

    expect(run).toHaveBeenCalledOnce()
    expect(runWithRelation.mock.calls[0][1]).toEqual({})
    expect(runWithRelation.mock.calls[0][2]).toEqual({
      name: 'origine',
      source: 'CREATE TEMP VIEW "origine" AS (\nSELECT * FROM "ventes"\n);\nSELECT * FROM "origine"',
      inputs: { ventes: [{ montant: 14 }] },
    })
    expect(session.registry.latest(initial.id)?.inputs).toEqual([{ cellId: data.id, revision: 1 }])
    expect(session.registry.latest(data.id)?.revision).toBe(2)
  })

  it('conserve le reçu quand la fiche de la vue active a expiré avant la lecture', async () => {
    const source = view('ventes', 'SELECT 1 AS extrait')
    const python = makeCell('python', 'total', 'ventes.count("*")', [source.id])
    const { session, runWithRelation } = open(source, python)
    await session.run(source.id)
    const other = makeCell('python', 'autre', '1')
    for (let i = 0; i < 2000; i++) session.registry.record(other, { value: i, ms: 1 }, [])
    expect(session.registry.get(source.id, 1)).toBeUndefined()
    const transfer = {
      name: 'ventes',
      rows: 1,
      bytes: 1024,
      schema: { format: 'duckdb' as const, columns: [{ name: 'extrait', type: 'INTEGER' }] },
    }
    runWithRelation.mockResolvedValueOnce({ value: 1, stdout: '', transfer })
    await session.run(python.id)
    expect(session.registry.latest(python.id)?.transfer).toEqual({
      ...transfer,
      cellId: source.id,
      revision: 1,
    })
  })

  it('continue de transmettre un tableau JSON classique sans changer son type', async () => {
    const table = { ...view('ventes', 'SELECT 1 AS extrait'), view: undefined }
    const python = makeCell('python', 'lecture', 'len(ventes)', [table.id])
    const { session, run, runWithRelation } = open(table, python)
    await session.run(python.id)
    expect(run).toHaveBeenLastCalledWith('python', python.source, { ventes: [{ extrait: 1 }] })
    expect(runWithRelation).not.toHaveBeenCalled()
  })

  it('refuse deux vues, sans repli sur les extraits', async () => {
    const a = view('ventes', 'SELECT 1 AS prix')
    const b = view('tarifs', 'SELECT 2 AS prix')
    const python = makeCell('python', 'lecture', 'ventes', [a.id, b.id])
    const { session, run, runWithRelation } = open(a, b, python)
    await expect(session.run(python.id)).rejects.toThrow()
    expect(runWithRelation).not.toHaveBeenCalled()
    expect(run.mock.calls.every(([language]) => language === 'duckdb')).toBe(true)
  })

  it('ne transmet jamais à Python le fichier brut joint à une vue', async () => {
    const file: Cell = { ...makeCell('data', 'donnees', ''), parquet: true }
    const filtered = view('ventes', 'SELECT prix FROM donnees', file)
    const python = makeCell('python', 'lecture', 'ventes', [filtered.id, file.id])
    const { session, run, runWithRelation } = open(file, filtered, python)
    await session.attachFile(file, new File(['PAR1testPAR1'], 'test.parquet'), 0)
    await expect(session.run(python.id)).rejects.toThrow()
    expect(runWithRelation).not.toHaveBeenCalled()
    expect(run.mock.calls.every(([language]) => language === 'duckdb')).toBe(true)
  })

  it('refuse la lecture en mode interactif avant de lancer les moteurs', async () => {
    const sales = view('ventes', 'SELECT 42 AS prix')
    const python = makeCell('python', 'lecture', 'ventes', [sales.id])
    const { session, run, runWithRelation } = open(sales, python)
    session.setInteractive(true)
    await expect(session.run(python.id)).rejects.toThrow(/mode reproductible/)
    expect(run).not.toHaveBeenCalled()
    expect(runWithRelation).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'ne livre aucun aperçu DuckLake à Python, vues imbriquées %s',
    async (nested) => {
      const lake: Cell = { ...makeCell('data', 'ventes', ''), delimited: 'csv', lakeId: 'b'.repeat(64) }
      const initial = view('origine', 'SELECT prix FROM ventes@v1', lake)
      const projection = view('prix_nets', 'SELECT prix FROM origine', initial)
      const python = makeCell('python', 'lecture', '1', [nested ? projection.id : lake.id])
      const run = vi.fn<ExecutionPort['run']>()
      const runWithRelation = vi.fn<NonNullable<ExecutionPort['runWithRelation']>>()
      const query = vi.fn(async () => ({
        version: 1,
        versions: [1],
        columns: ['prix'],
        rows: [{ prix: 10 }],
        total: 25000,
      }))
      const session = new Session(
        blank('Historique', [lake, initial, projection, python]),
        false,
        undefined,
        'historique',
        { query },
      )
      session.setEnvironment({ profile, run, runWithRelation, dispose() {} })
      await expect(session.run(python.id)).rejects.toThrow()
      expect(session.snapshot().results[python.id].error).toMatch(/table versionnée/)
      expect(run).not.toHaveBeenCalled()
      expect(runWithRelation).not.toHaveBeenCalled()
    },
  )
})
