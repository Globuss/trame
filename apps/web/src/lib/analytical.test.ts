import { describe, expect, it, vi } from 'vitest'
import { parseNotebook, serializeNotebook, serializeTemplate, type Cell } from '@trame/domain'
import type { KernelSession } from '@trame/kernels'
import { Session } from './session'
import { blank, makeCell } from './templates'
import { exportRegistry } from './registry-export'
import { exportJupyter, importJupyter } from './jupyter'
import { columnsOf, makeQuery } from './sql-query'
import { compareVersions } from './versions'
import { displayValue } from './dynamic'

function scenario() {
  const sample = [{ id: '0007', volume: 42 }]
  const file = new File(['donnée privée'], 'ventes-privees.parquet')
  const source: Cell = { ...makeCell('data', 'source_p', ''), parquet: true }
  const table = makeCell('data', 'tarifs', '[{"id":"0007","prix":3}]')
  const query: Cell = {
    ...makeCell(
      'sql',
      'bilan',
      'SELECT SUM(volume * prix) AS total FROM source_p JOIN tarifs USING(id)',
      [source.id, table.id],
    ),
    engine: 'duckdb',
  }
  const run = vi.fn<KernelSession['run']>(async (_, sql) => ({
    value: sql.includes('LIMIT 50') ? sample : [{ total: 126000 }],
    stdout: '',
  }))
  const doc = blank('Atelier', [source, table, query])
  const session = new Session(doc, false, { run, dispose: vi.fn() })
  return { source, table, query, sample, file, run, doc, session }
}

describe('Analyses locales avec DuckDB', () => {
  it('attache uniquement le fichier choisi et distingue aperçu et entrée complète', async () => {
    const { doc, source, query, session, run, file } = scenario()
    await session.attachFile(source, file, 0)
    expect(displayValue(doc, session.snapshot().results, source.name)).toBe(
      '1 ligne dans l’aperçu Parquet',
    )
    await session.run(query.id)
    expect(run).toHaveBeenLastCalledWith(
      'duckdb',
      query.source,
      { tarifs: [{ id: '0007', prix: 3 }] },
      false,
      undefined,
      { source_p: file },
      true,
      undefined,
    )
    expect(run.mock.calls.at(-1)?.[5]?.source_p).toBe(file)
    expect(session.registry.latest(query.id)).toMatchObject({
      engine: 'duckdb',
      inputs: [{ cellId: source.id, revision: 1 }, { revision: 1 }],
    })
    expect(session.registry.latest(source.id)?.parquet).toBe(true)
    const output = session.snapshot().doc
    const jupyter = exportJupyter(output)
    for (const json of [
      jupyter,
      serializeNotebook(output),
      serializeTemplate(output),
      exportRegistry(session.registry),
      JSON.stringify(session.snapshot().log),
    ])
      expect(json).not.toMatch(/ventes-privees|donnée privée|126000|"volume":42/)
    expect(importJupyter(jupyter, 'test.ipynb').doc).toEqual(doc)
    expect(parseNotebook(serializeTemplate(doc)).cells[0]).toEqual(source)
    session.clear()
    expect(session.hasFile(source.id)).toBe(false)
    await expect(session.run(query.id)).rejects.toThrow(/source_p/)
    expect(run).toHaveBeenCalledTimes(2)
  })
  it('préserve une liaison existante après échec et invalide les calculs après remplacement', async () => {
    const { session, file, source, query, run } = scenario()
    await session.attachFile(source, file, 0)
    await session.run(query.id)
    run.mockRejectedValueOnce(new Error('Parquet invalide'))
    await expect(session.attachFile(source, file, 0)).rejects.toThrow(/invalide/)
    expect(session.snapshot().results[query.id].stale).toBeFalsy()
    expect(session.snapshot().running).toBeUndefined()
    expect(session.registry.history(source.id)).toHaveLength(1)
    await session.attachFile(source, new File(['nouvelle source'], 'autre.parquet'), 0)
    expect(session.snapshot().results[query.id].stale).toBe(true)
    await session.run(query.id)
    expect(session.registry.latest(query.id)?.inputs[0].revision).toBe(2)
    session.dispatch({ type: 'remove', id: source.id })
    session.undo()
    expect(session.hasFile(source.id)).toBe(false)
    expect(session.snapshot().results[source.id]).toBeUndefined()
  })
  it('ne rattache jamais un fichier après arrêt du chargement', async () => {
    const { file, source, run } = scenario()
    const session = new Session(blank(), false, { run, dispose: vi.fn() })
    const pending = session.attachFile(source, file, 0)
    session.stop()
    expect(await pending).toBe(false)
    expect(session.snapshot().doc.cells).toHaveLength(0)
    expect(session.hasFile(source.id)).toBe(false)
  })
  it('réserve la source complète aux requêtes DuckDB, refuse les chemins persistants', () => {
    const { doc, source, query, session } = scenario()
    expect(() =>
      session.dispatch({ type: 'update', id: query.id, patch: { engine: 'sqlite' } }),
    ).toThrow(/DuckDB/)
    expect(() =>
      session.dispatch({ type: 'update', id: source.id, patch: { source: 'file.parquet' } }),
    ).toThrow(/Parquet/)
    expect(() =>
      session.dispatch({ type: 'update', id: source.id, patch: { engine: 'duckdb' } }),
    ).toThrow(/SQL/)
    expect(() => parseNotebook(JSON.stringify(doc).replace('duckdb', 'autre'))).toThrow(/SQL/)
    expect(() =>
      session.dispatch({
        type: 'insert',
        index: 0,
        cell: makeCell('typescript', 'non', 'source_p', [source.id]),
      }),
    ).toThrow(/DuckDB/)
  })
  it('distingue les moteurs après un changement et isole DuckDB en session interactive', async () => {
    const { table, run } = scenario()
    const cell = makeCell('sql', 'montant', 'SELECT count(*) FROM tarifs', [table.id])
    const doc = blank('Ventes', [table, cell])
    const session = new Session(doc, false, { run, dispose: vi.fn() })
    await session.run(cell.id)
    expect(run.mock.calls[0][0]).toBe('sql')
    session.dispatch({ type: 'update', id: cell.id, patch: { engine: 'duckdb' } })
    expect(session.snapshot().results[cell.id].stale).toBe(true)
    expect(compareVersions(doc, session.snapshot().doc)).toMatchObject([{ change: 'Moteur SQL' }])
    session.setInteractive(true)
    await session.run(cell.id)
    expect(run.mock.calls.at(-1)?.[0]).toBe('duckdb')
    expect(session.registry.latest(cell.id)).toMatchObject({ engine: 'duckdb', interactive: false })
    session.undo()
    expect(session.snapshot().results[cell.id]).toBeUndefined()
  })
  it('génère la médiane exclusivement pour les tables DuckDB', () => {
    const fields = columnsOf([{ prix: 4 }])
    const calculation = { calculation: 'median', measure: 'prix' } as const
    expect(() => makeQuery('ventes', fields, calculation)).toThrow(/DuckDB/)
    expect(makeQuery('ventes', fields, { ...calculation, engine: 'duckdb' })).toContain(
      'MEDIAN(t."prix")',
    )
  })
})
