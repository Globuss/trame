import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { RevisionRegistry, parseNotebook, serializeNotebook, type Cell } from '@trame/domain'
import { runSql } from '../../../../libs/kernels/src/sql'
import type { ExecutionPort } from '@/runners/application/execution'
import { Session } from './session'
import { blank, makeCell } from './templates'
import { liveNotebook, prepareSql, SqlHistory } from './sqlHistory'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')

async function sample() {
  const sales = makeCell('data', 'ventes', '[{"montant":14}]')
  const query = makeCell('sql', 'total', 'SELECT * FROM ventes', [sales.id])
  const run = vi.fn<ExecutionPort['run']>((_, sql, inputs) => runSql(sql, inputs, wasm))
  const session = new Session(blank('Ventes', [sales, query]), false, { run, dispose() {} })
  const update = (id: string, source: string) =>
    session.dispatch({ type: 'update', id, patch: { source } })
  const select = (sql: string) => update(query.id, sql)
  const output = () => session.snapshot().results[query.id]
  const inputs = () => session.registry.latest(query.id)?.inputs
  await session.run(sales.id)
  update(sales.id, '[{"montant":42}]')
  await session.run(sales.id)
  return { session, sales, query, update, select, output, inputs, run }
}

describe('Versions SQL du registre de session', () => {
  it('lit la version liée sans rejouer la source périmée ni déplacer le résultat courant', async () => {
    const { session, sales, query, select, update, output, inputs, run } = await sample()
    select('SELECT ventes.montant FROM "ventes" VERSION AS OF 1')
    update(sales.id, 'source temporairement invalide')
    await session.run(query.id)
    expect(output().value).toEqual([{ montant: 14 }])
    expect(inputs()).toEqual([{ cellId: sales.id, revision: 1 }])
    expect(session.registry.latest(sales.id)?.revision).toBe(2)
    expect(session.snapshot().results[sales.id]).toMatchObject({ stale: true, value: [{ montant: 42 }] })
    const before = output()
    update(sales.id, '[{"montant":99}]')
    await session.run(sales.id)
    expect(output()).toBe(before)
    expect(run).toHaveBeenCalledTimes(1)
    select('SELECT * FROM ventes')
    await session.run(query.id)
    expect(output().value).toEqual([{ montant: 99 }])
    expect(inputs()).toEqual([{ cellId: sales.id, revision: 3 }])
  })

  it('joint deux versions fixes et la dernière avec une seule injection par version', async () => {
    const { session, sales, query, select, update, output, inputs, run } = await sample()
    select(`SELECT a.montant AS avant, b.montant - a.montant AS ecart, c.montant AS actuel
      FROM ventes@v1 a CROSS JOIN ventes VERSION AS OF 2 AS b
      CROSS JOIN ventes c CROSS JOIN ventes@v1 d`)
    update(sales.id, '[{"montant":78}]')
    await session.run(query.id)
    expect(output().value).toEqual([{ avant: 14, ecart: 28, actuel: 78 }])
    expect(inputs()).toEqual([3, 1, 2].map((revision) => ({ cellId: sales.id, revision })))
    expect(Object.keys(run.mock.calls[0][2])).toHaveLength(3)
    update(sales.id, '[]')
    expect(output().stale).toBe(true)
  })

  it('préserve chaînes et commentaires, et transmet les données historiques à DuckDB', async () => {
    const { session, sales, query, select, inputs, run } = await sample()
    const sql = "SELECT 'FROM ventes@v2' AS texte, t.montant FROM ventes@v1 t -- JOIN ventes"
    select(sql)
    session.dispatch({ type: 'update', id: query.id, patch: { engine: 'duckdb' } })
    run.mockResolvedValueOnce({ value: [], stdout: '' })
    await session.run(query.id)
    expect(run).toHaveBeenCalledWith(
      'duckdb',
      sql.replace('ventes@v1', '"ventes"'),
      { ventes: [{ montant: 14 }] },
      false,
      undefined,
      {},
      true,
      undefined,
    )
    expect(inputs()).toEqual([{ cellId: sales.id, revision: 1 }])
    expect(session.snapshot().doc.cells[1].source).toBe(sql)
  })

  it.each([
    ['ventes@v44', /indisponible/],
    ['ventes VERSION AS OF 0', /entier/],
    ['ventes@v1.5', /entier/],
    ['secret@v1', /Liez/],
  ] as const)('refuse %s avant tout envoi au moteur', async (ref, message) => {
    const { session, query, select, run, output } = await sample()
    select('SELECT * FROM ' + ref)
    await expect(session.run(query.id)).rejects.toThrow(/total/)
    expect(output().error).toMatch(message)
    expect(run).not.toHaveBeenCalled()
  })

  it('ne substitue pas une nouvelle v1 après effacement ou réouverture', async () => {
    const { session, query, sales, select, run } = await sample()
    select('SELECT * FROM ventes@v1')
    const doc = parseNotebook(serializeNotebook(session.snapshot().doc))
    expect(JSON.stringify(doc)).not.toContain('14}')
    session.clear()
    const copy = new Session(doc, false, { run, dispose() {} })
    for (const book of [session, copy]) {
      await book.run(sales.id)
      await expect(book.run(query.id)).rejects.toThrow(/total/)
      expect(book.snapshot().results[query.id].error).toMatch(/autre session/)
      expect(run).not.toHaveBeenCalled()
    }
    session.sqlHistory.reconnect(doc.cells[1])
    await session.run(query.id)
    expect(session.snapshot().results[query.id].value).toEqual([{ montant: 42 }])
  })

  it('évite de prendre une CTE homonyme pour le tableau historique', async () => {
    const { session, query, select, output } = await sample()
    select('WITH ventes AS (SELECT 123 AS montant) SELECT t.montant FROM ventes@v1 t')
    await session.run(query.id)
    expect(output().value).toEqual([{ montant: 14 }])
  })

  it('ne rattache que les versions confirmées, même après duplication ou annulation', async () => {
    const { session, query, select } = await sample()
    select('SELECT * FROM ventes@v1')
    session.clear()
    const original = session.snapshot().doc.cells[1]
    const copy = { ...original, id: 'copie' }
    session.sqlHistory.inherit(original, copy.id)
    session.sqlHistory.reconnect({ ...original, source: 'SELECT * FROM ventes@v2' })
    expect(session.sqlHistory.detached(original)).toBe(true)
    session.sqlHistory.reconnect(original)
    expect(session.sqlHistory.detached(original)).toBe(false)
    expect(session.sqlHistory.detached(copy)).toBe(true)
    expect(session.sqlHistory.detached(query)).toBe(false)
  })

  it('garde la sortie historique en cas de modification groupée et d’annulation en amont', async () => {
    const { session, sales, query, select, output, run } = await sample()
    session.dispatch({
      type: 'convert',
      id: sales.id,
      to: 'sql',
      source: 'SELECT 90 AS montant',
      dependsOn: [],
    })
    select('SELECT * FROM ventes@v1')
    await session.run(query.id)
    const result = output()
    session.dispatch({ type: 'replace', changes: [{ id: sales.id, source: 'SELECT 25 AS montant' }] })
    expect(output()).toBe(result)
    session.undo()
    expect(output()).toBe(result)
    expect(run).toHaveBeenCalledTimes(1)
  })
  it('transmet au profil isolé la version demandée seule, sans effacer la provenance', async () => {
    const { session, sales, query, select, inputs, run } = await sample()
    select('SELECT * FROM ventes@v1')
    const profile = {
      id: 'analyse',
      label: 'Analyse',
      version: 'a'.repeat(64),
      languages: ['sql' as const],
      timeoutMs: 3000,
      memoryMiB: 64,
      maxFileMiB: 1,
      cpus: 1,
    }
    session.setEnvironment({ profile, run, dispose() {} })
    await session.run(query.id)
    expect(run).toHaveBeenCalledWith('sql', 'SELECT * FROM "ventes"', { ventes: [{ montant: 14 }] })
    expect(inputs()).toEqual([{ cellId: sales.id, revision: 1 }])
    expect(session.registry.latest(query.id)?.runner).toMatchObject({
      id: profile.id,
      version: profile.version,
    })
  })

  it('préserve une analyse sur un agrégat figé quand le fichier Parquet sous-jacent est remplacé', async () => {
    const file: Cell = { ...makeCell('data', 'mouvements', ''), parquet: true }
    const query: Cell = {
      ...makeCell('sql', 'total', 'SELECT SUM(prix) AS prix FROM mouvements', [file.id]),
      engine: 'duckdb',
    }
    const analysis = makeCell('sql', 'bilan', 'SELECT * FROM total', [query.id])
    const run = vi.fn<ExecutionPort['run']>(async () => ({ value: [{ prix: 42 }], stdout: '' }))
    const book = new Session(blank('Ventes', [file, query, analysis]), false, { run, dispose() {} })
    await book.attachFile(file, new File(['A'], 'A.parquet'), 0)
    await book.run(query.id)
    book.dispatch({ type: 'update', id: analysis.id, patch: { source: 'SELECT * FROM total@v1' } })
    await book.run(analysis.id)
    const before = book.snapshot().results[analysis.id]
    await book.attachFile(file, new File(['B'], 'B.parquet'), 0)
    expect(book.snapshot().results[query.id].stale).toBe(true)
    expect(book.snapshot().results[analysis.id]).toBe(before)
  })

  it('refuse un aperçu Parquet, une valeur non tabulaire ou évincée sans charger les autres versions', () => {
    const table = makeCell('data', 'ventes', '[]')
    const query = makeCell('sql', 'bilan', 'SELECT * FROM ventes@v1', [table.id])
    const registry = new RevisionRegistry(16)
    const resolve = (n: number) => {
      const current = { ...query, source: 'SELECT * FROM ventes@v' + n }
      const doc = blank('Test', [table, current])
      return prepareSql(
        current,
        liveNotebook(doc).cells[1],
        new Map([[table.id, table]]),
        registry,
        new SqlHistory(blank()),
      )
    }
    const add = (cell: Cell, value: unknown) => registry.record(cell, { value, ms: 0 }, [])
    add({ ...table, parquet: true, source: '' }, [{ x: 1 }])
    expect(() => resolve(1)).toThrow(/Parquet/)
    add(table, 42)
    expect(() => resolve(2)).toThrow(/tableau/)
    add(table, [{ x: 2 }])
    add(table, [{ x: 3 }])
    expect(() => resolve(3)).toThrow(/indisponible/)
    expect(resolve(4).values).toEqual({ ventes: [{ x: 3 }] })
  })
})
