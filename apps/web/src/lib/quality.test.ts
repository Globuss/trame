import { readFile } from 'node:fs/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  anomaliesSql,
  openNotebook,
  parseNotebook,
  qualitySql,
  serializeNotebook,
  type Cell,
  type QualityRule,
} from '@trame/domain'
import type { LakeResult } from '@trame/execution-contract'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import type { ExecutionPort } from '@/runners/application/execution'
import type { TableReader } from '@/lake/queries'
import { exportRegistry } from './registry-export'
import { exportJupyter, importJupyter } from './jupyter'
import { qualityVerdict } from './quality'
import { Session } from './session'
import { readTables } from './tabular'
import { blank, makeCell } from './templates'

const rule: QualityRule = { kind: 'unique', column: 'code', severity: 'error' }
const check = (input: Cell, config = rule) =>
  makeCell('quality', 'controle', JSON.stringify(config), [input.id])
const engine: ExecutionPort = {
  run(language, statement, inputs, _interactive, _bindings, files, preview) {
    expect(language).toBe('duckdb')
    return runDuckDB(statement, inputs, files, preview)
  },
  dispose() {},
}
afterEach(() => vi.unstubAllGlobals())

describe('Contrôles dans le plan de calcul', () => {
  it.each(['mars', 'avril'])(
    'vérifie la clôture de %s sur la vue et les contrôles du kit métier',
    async (month) => {
      vi.stubGlobal('Worker', DuckWorker)
      const path = 'exemples/facturation/participant/'
      const file = await readFile(path + 'facturation.app.trame.json', 'utf8')
      const { notebook, application } = openNotebook(file)
      expect(application).toBe(true)
      const { doc } = importJupyter(exportJupyter(notebook), 'factures.ipynb')
      expect(doc).toEqual(notebook)
      const march = month === 'mars'
      const session = new Session(march ? notebook : doc, false, engine)
      expect(session.snapshot().results).toEqual({})
      if (!march) {
        const csv = await readFile(path + 'avril.csv', 'utf8')
        const [table] = await readTables(new File([csv], 'avril.csv'))
        session.dispatch({
          type: 'update',
          id: 'factures',
          patch: { source: JSON.stringify(table.rows) },
        })
      }
      await session.refresh()
      const { results } = session.snapshot()
      expect(results.detail_du_lot.view).toBe(true)
      if (march)
        expect(results.detail_du_lot.value).toMatchObject([
          { client: 'C12' },
          { client: null },
          { client: '' },
          { client: ' ' },
          { client: 'C11' },
          { client: 'C30' },
        ])
      expect(results.montant_brut.value).toEqual([{ total_eur: march ? 1000 : 1250 }])
      expect(qualityVerdict(results.codes_clients.value)).toMatchObject({
        total: 6,
        anomalies: march ? 1 : 0,
        status: march ? 'warning' : 'ok',
      })
      expect(qualityVerdict(results.references.value)).toMatchObject({
        total: 6,
        anomalies: march ? 1 : 0,
        status: march ? 'error' : 'ok',
      })
    },
    20000,
  )

  it('rejoue le carnet de démonstration et actualise les trois verdicts après correction', async () => {
    vi.stubGlobal('Worker', DuckWorker)
    const doc = parseNotebook(await readFile('exemples/controle-commandes.trame.json', 'utf8'))
    const session = new Session(doc, false, engine)
    const statuses = () =>
      doc.cells
        .filter((c) => c.type === 'quality')
        .map((c) => qualityVerdict(session.snapshot().results[c.id].value)?.status)
    await session.run()
    expect(statuses()).toEqual(['error', 'warning', 'ok'])
    const source = doc.cells.find((c) => c.id === 'commandes')!
    const rows = JSON.parse(source.source)
    rows[2].reference = 'C103'
    rows[3].montant = 50
    session.dispatch({ type: 'update', id: source.id, patch: { source: JSON.stringify(rows) } })
    await session.refresh()
    expect(statuses()).toEqual(['ok', 'ok', 'ok'])
  }, 20000)
  it('contrôle une vue complète et permet d’inspecter les doublons hors aperçu', async () => {
    vi.stubGlobal('Worker', DuckWorker)
    const source = makeCell(
      'data',
      'ventes',
      JSON.stringify(Array.from({ length: 80 }, (_, i) => ({ code: i >= 78 ? 77 : i }))),
    )
    const view: Cell = {
      ...makeCell('sql', 'details', 'SELECT code FROM ventes', [source.id]),
      view: true,
      engine: 'duckdb',
    }
    const control = check(view)
    const query: Cell = {
      ...makeCell('sql', 'anomalies', anomaliesSql(rule, view.name), [view.id]),
      engine: 'duckdb',
    }
    const session = new Session(
      parseNotebook(serializeNotebook(blank('Qualité', [source, view, control, query]))),
      false,
      engine,
    )
    expect(session.snapshot().results).toEqual({})
    await session.run()
    const { results } = session.snapshot()
    expect(results[view.id].value).toHaveLength(50)
    expect(results[control.id].value).toEqual([
      { total: 80, anomalies: 2, measure: 78, status: 'error' },
    ])
    expect(results[query.id].value).toEqual(Array(3).fill({ code: 77 }))
    const before = session.snapshot()
    const registry = exportRegistry(session.registry)
    const verdict = results[control.id]
    expect(await session.inspectAnomalies(control.id, verdict)).toEqual(results[query.id].value)
    expect(session.snapshot()).toBe(before)
    expect(exportRegistry(session.registry)).toBe(registry)
    expect(session.registry.get(control.id, 1)).toMatchObject({
      type: 'quality',
      engine: 'duckdb',
      inputs: [{ cellId: view.id, revision: 1 }],
    })
    session.dispatch({ type: 'update', id: source.id, patch: { source: '[{"code":4}]' } })
    expect(session.snapshot().results[control.id].stale).toBe(true)
    await expect(session.inspectAnomalies(control.id, verdict)).rejects.toThrow('Actualisez')
    await session.run(control.id)
    await expect(
      session.inspectAnomalies(control.id, session.snapshot().results[control.id]),
    ).rejects.toThrow('Actualisez')
    expect(session.snapshot().results[control.id].value).toEqual([
      { total: 1, anomalies: 0, measure: 1, status: 'ok' },
    ])
  }, 20000)

  it('vérifie dans DuckDB le décompte et le détail de chaque règle en présence de NULL et de texte', async () => {
    vi.stubGlobal('Worker', DuckWorker)
    const cases = [
      ['required', 1, 5, 1],
      ['minimum', 2, -1, 2],
      ['maximum', 3, 5, 3],
      ['allowed', 2, 3, 2],
      ['unique', 1, 4, 2],
    ] as const
    const column = 'prix "TTC"'
    const inputs = {
      ventes: ['5', null, '-1', '5', '1', 'invalide'].map((value) => ({ [column]: value })),
    }
    // Une seule initialisation du moteur Wasm pour les dix requêtes.
    const checks = cases.map(([kind], i) => {
      const config: QualityRule = {
        kind,
        column,
        severity: 'warning',
        ...(kind === 'allowed'
          ? { values: ['5', '-1'] }
          : kind === 'minimum' || kind === 'maximum'
            ? { threshold: 1 }
            : {}),
      }
      return (
        'SELECT ' +
        i +
        ' AS id, *, (SELECT count(*) FROM (' +
        anomaliesSql(config, 'ventes') +
        ')) AS details FROM (' +
        qualitySql(config, 'ventes') +
        ')'
      )
    })
    const result = await runDuckDB(checks.join(' UNION ALL ') + ' ORDER BY id', inputs)
    expect(result.value).toEqual(
      cases.map(([, anomalies, measure, details], id) => ({
        id,
        status: 'warning',
        total: 6,
        anomalies,
        measure,
        details,
      })),
    )
  }, 15000)

  it('limite les lignes visibles à 20, même si toutes sont en anomalie', async () => {
    vi.stubGlobal('Worker', DuckWorker)
    const source = makeCell(
      'data',
      'ventes',
      JSON.stringify(Array.from({ length: 60 }, (_, code) => ({ code }))),
    )
    const control = check(source, {
      kind: 'minimum',
      column: 'code',
      threshold: 100,
      severity: 'warning',
    })
    const session = new Session(blank('Test', [source, control]), false, engine)
    await session.run()
    const verdict = session.snapshot().results[control.id]
    expect(qualityVerdict(verdict.value)?.anomalies).toBe(60)
    expect(await session.inspectAnomalies(control.id, verdict)).toHaveLength(20)
  }, 15000)

  it('refuse les statuts incohérents et les résultats tronqués', async () => {
    expect(qualityVerdict([{ total: 2, anomalies: 1, status: 'ok', measure: 1 }])).toBeUndefined()
    expect(qualityVerdict([{ total: 2, anomalies: 3, status: 'warning', measure: 1 }])).toBeUndefined()
    const table = makeCell('data', 'ventes', '[{"code":1}]')
    const control = check(table)
    const session = new Session(blank('Test', [table, control]), false, {
      run: async () => ({
        value: [{ total: 1, anomalies: 0, status: 'ok', measure: 1 }],
        stdout: '',
        truncated: true,
      }),
      dispose() {},
    })
    await expect(session.run()).rejects.toThrow()
    expect(session.registry.get(control.id, 1)).toBeUndefined()
  })
})

const identity = 'b'.repeat(64)
const lake: Cell = { ...makeCell('data', 'ventes', ''), delimited: 'csv', lakeId: identity }
function testSession(
  current: number | null,
  previous: number | null,
  invalid = 0,
  versions = [5, 2, 1],
) {
  const control = check(lake, { kind: 'variation', threshold: 10, column: 'prix', severity: 'warning' })
  const query = vi.fn<TableReader['query']>(async (_key, _id, version = 5, sql): Promise<LakeResult> => {
    const rows = sql ? [{ amount: version === 5 ? current : previous, invalid }] : [{ prix: 1000 }]
    return {
      version,
      versions,
      columns: ['prix'],
      rows,
      total: 5242879,
      schema: {
        format: 'duckdb',
        columns: sql
          ? [
              { name: 'amount', type: 'DOUBLE' },
              { name: 'invalid', type: 'BIGINT' },
            ]
          : [{ name: 'prix', type: 'BIGINT' }],
      },
    }
  })
  const session = new Session(blank('Test', [lake, control]), false, engine, 'local', { query })
  return { query, session, control }
}

describe('Détail des contrôles sur table versionnée', () => {
  function prepare() {
    const control = check(lake)
    const summary = { total: 70, anomalies: 1, measure: 69, status: 'error' }
    const query = vi.fn<TableReader['query']>(async (_key, _id, version = 5, sql) => ({
      version,
      versions: [5, 2],
      columns: ['code'],
      total: 70,
      rows: !sql ? [{ code: 1 }] : sql.endsWith('LIMIT 20') ? [{ code: 42 }, { code: 42 }] : [summary],
    }))
    return {
      session: new Session(blank('Test', [lake, control]), false, engine, 'local', { query }),
      control,
      query,
    }
  }

  it('lit la version contrôlée sans publier de résultat et rejette une autre version', async () => {
    const { session, control, query } = prepare()
    await session.run()
    const snapshot = session.snapshot()
    const verdict = snapshot.results[control.id]
    expect(query).toHaveBeenCalledTimes(2)
    expect(await session.inspectAnomalies(control.id, verdict)).toEqual([{ code: 42 }, { code: 42 }])
    expect(query.mock.calls[2].slice(1, 5)).toEqual([
      identity,
      5,
      expect.stringMatching(/LIMIT 20$/),
      'ventes',
    ])
    query.mockResolvedValueOnce({
      version: 6,
      versions: [6, 5],
      columns: ['code'],
      total: 70,
      rows: [{ code: 17 }],
    })
    await expect(session.inspectAnomalies(control.id, verdict)).rejects.toThrow('Version')
    expect(session.snapshot()).toBe(snapshot)
  })

  it('écarte une lecture fermée ou devenue obsolète en vol', async () => {
    const { session, control, query } = prepare()
    await session.run()
    const verdict = session.snapshot().results[control.id]
    const abort = new AbortController()
    const pending = session.inspectAnomalies(control.id, verdict, abort.signal)
    abort.abort()
    expect(query.mock.calls[2][5]?.aborted).toBe(true)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const late = session.inspectAnomalies(control.id, verdict)
    session.lostVersionedTable(lake.id)
    await expect(late).rejects.toThrow('contrôle')
  })
})

describe('Variation de somme DuckLake', () => {
  it.each([
    [110, 100, 10, 'ok'],
    [0.33, 0.3, 10, 'ok'],
    [-95, -100, 5, 'ok'],
    [80, 100, -20, 'warning'],
    [0, 0, 0, 'ok'],
    [10, 0, null, 'warning'],
  ] as const)('compare %s à %s, y compris au seuil', async (current, previous, measure, status) => {
    const { session, query, control } = testSession(current, previous)
    await session.run()
    const result = session.snapshot().results[control.id]
    const verdict = qualityVerdict(result.value)!
    expect(result.schema).toBeUndefined()
    expect(session.registry.latest(control.id)?.resource).toMatchObject({
      schema: {
        format: 'json',
        columns: expect.arrayContaining([{ name: 'anomalies', type: 'NUMBER' }]),
      },
    })
    expect(verdict).toMatchObject({
      total: 1,
      status,
      current,
      previous,
      previousVersion: 2,
      version: 5,
    })
    if (verdict.anomalies)
      await expect(session.inspectAnomalies(control.id, result)).rejects.toThrow('variation')
    if (measure === null) expect(verdict.measure).toBeNull()
    else expect(verdict.measure).toBeCloseTo(measure)
    expect(query.mock.calls.slice(1).map((call) => call[2])).toEqual([5, 2])
    expect(query.mock.calls[1][3]).toMatch(/SUM\(/)
    expect(query.mock.calls[1][3]).toBe(query.mock.calls[2][3])
    expect(session.registry.get(control.id, 1)?.lake).toEqual({
      tableId: identity,
      version: 5,
      previousVersion: 2,
    })
    expect(exportRegistry(session.registry)).not.toContain('"current"')
  })
  it.each([
    [100, null, 0],
    [100, 99, 1],
    [null, 100, 0],
  ] as const)(
    'refuse de comparer des sommes absentes ou partielles',
    async (current, previous, invalid) => {
      const { session, control } = testSession(current, previous, invalid)
      await expect(session.run()).rejects.toThrow()
      expect(session.snapshot().results[control.id].error).toMatch(/numérique/)
    },
  )
  it('ne désigne aucune référence fictive pour le premier instantané', async () => {
    const { session, control, query } = testSession(4, 4, 0, [5])
    await expect(session.run()).rejects.toThrow()
    expect(session.snapshot().results[control.id].error).toContain('précédente')
    expect(query).toHaveBeenCalledTimes(2)
  })
})
