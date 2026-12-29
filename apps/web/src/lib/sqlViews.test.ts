import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Cell, serializeNotebook, openNotebook } from '@trame/domain'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import type { ExecutionPort } from '@/runners/application/execution'
import { exportRegistry } from './registry-export'
import { displayValue } from './dynamic'
import { Session } from './session'
import { blank, makeCell } from './templates'

function sql(name: string, source: string, ...inputs: Cell[]): Cell {
  return {
    ...makeCell(
      'sql',
      name,
      source,
      inputs.map((c) => c.id),
    ),
    engine: 'duckdb',
  }
}

function view(name: string, source: string, ...inputs: Cell[]): Cell {
  return { ...sql(name, source, ...inputs), view: true }
}

function notebook(...cells: Cell[]) {
  const run = vi.fn<ExecutionPort['run']>((_, source, inputs, _mode, _bindings, files, allowPreview) =>
    runDuckDB(source, inputs, files, allowPreview),
  )
  const session = new Session(blank('Vues', cells), false, { run, dispose() {} })
  const output = (cell: Cell) => session.snapshot().results[cell.id]
  return { run, session, output }
}

describe('Vues DuckDB entre cellules', () => {
  beforeEach(() => vi.stubGlobal('Worker', DuckWorker))
  afterEach(() => vi.unstubAllGlobals())

  it('recalcule le carnet de démonstration sur toutes les ventes quand le seuil change', async () => {
    const file = new URL('../../../../exemples/ventes-simulees.trame.json', import.meta.url)
    const { cells } = openNotebook(readFileSync(file, 'utf8')).notebook
    const { session, output } = notebook(...cells)
    const [, ventes, seuil, bilan] = cells
    await session.run()
    expect(output(ventes).view).toBe(true)
    expect(output(ventes).value).toHaveLength(50)
    expect(output(ventes).value).toEqual(
      Array.from({ length: 50 }, (_, i) => ({ numero: i + 1, prix_eur: 100000 + i * 1000 })),
    )
    expect(output(bilan).value).toEqual([{ ventes_retenues: 50000, total: 100000 }])
    const source = JSON.stringify({ ...JSON.parse(seuil.source), value: 400000 })
    session.dispatch({ type: 'update', id: seuil.id, patch: { source } })
    await session.run(bilan.id)
    const { doc, results } = session.snapshot()
    expect(output(bilan).value).toEqual([{ ventes_retenues: 25000, total: 100000 }])
    expect(displayValue(doc, results, 'bilan.ventes_retenues')).toMatch(/^25\s000$/)
  }, 30000)

  it('ouvre le carnet prêt à relier et regroupe les lignes du fichier par nature de mutation', async () => {
    const file = new URL('../../../../exemples/mutations-foncieres.trame.json', import.meta.url)
    const { cells } = openNotebook(readFileSync(file, 'utf8')).notebook
    const { session, output } = notebook(...cells)
    const [, table, projection, bilan] = cells
    const csv =
      'No disposition|Date mutation|Nature mutation|Valeur fonciere|No voie\n' +
      '1|01/01/2025|Vente|200000,00|8\n'.repeat(60) +
      '2|05/01/2025|Echange|90000,00|4\n'
    await session.attachFile(table, new File([csv], 'donnees.csv'), 1)
    await session.run()
    expect(output(projection).value).toHaveLength(50)
    expect(output(bilan).value).toEqual([
      { nature_mutation: 'Vente', nb_lignes: 60 },
      { nature_mutation: 'Echange', nb_lignes: 1 },
    ])
  }, 20000)

  it('renomme les colonnes d’un CSV lié puis agrège toutes les lignes au-delà du budget JSON', async () => {
    const table = { ...makeCell('data', 'table_csv', ''), delimited: 'csv' as const }
    const projection = sql(
      'requete',
      `SELECT "No disposition" AS "disposition",
      "Date mutation" AS "date_mutation", "Nature mutation" AS "nature_mutation",
      "Valeur fonciere" AS "valeur_fonciere", "No voie" AS "numero_voie"
      FROM table_csv; -- noms de travail`,
      table,
    )
    const total = sql(
      'bilan',
      'SELECT nature_mutation, count(*) AS n, sum(valeur_fonciere) AS total FROM requete GROUP BY nature_mutation',
      projection,
    )
    const { run, session, output } = notebook(table, projection, total)
    const header = 'No disposition;Date mutation;Nature mutation;Valeur fonciere;No voie;Adresse\n'
    const row = '1;2025-01-03;Vente;125000;3;' + 'x'.repeat(99) + '\n'
    // TRAME_TEST_200_MIB=1 reproduit le cas volumineux sans ajouter un fichier au dépôt.
    const count = process.env.TRAME_TEST_200_MIB === '1' ? 200 * 8192 : 20_000
    const file = new File([header, row.repeat(count)], 'source.csv')
    await session.attachFile(table, file, 0)
    const before = serializeNotebook(session.snapshot().doc)
    await session.run(total.id)
    expect(run).toHaveBeenCalledTimes(3)
    expect(serializeNotebook(session.snapshot().doc)).toBe(before)
    expect(output(projection).value).toHaveLength(50)
    expect(output(projection).view).toBe(true)
    expect(output(total).value).toEqual([{ nature_mutation: 'Vente', n: count, total: count * 125000 }])
    expect(run.mock.calls.at(-1)?.[2]).toEqual({})
    expect(run.mock.calls.at(-1)?.[5]).toEqual({ table_csv: file })
    expect(session.registry.latest(total.id)?.inputs).toEqual([{ cellId: projection.id, revision: 1 }])
    expect(session.registry.latest(projection.id)?.inputs).toEqual([{ cellId: table.id, revision: 1 }])
    expect(exportRegistry(session.registry)).toContain('"view":true')
    expect(serializeNotebook(session.snapshot().doc)).not.toContain('125000')
    await session.attachFile(table, new File([header, row], 'autre.csv'), 0)
    expect(output(projection).stale).toBe(true)
    expect(output(total).stale).toBe(true)
    await session.refreshDependents(table.id)
    expect(output(projection).view).toBeUndefined()
    expect(session.registry.latest(projection.id)?.tabular).toBe(true)
    expect(session.registry.get(projection.id, 1)?.tabular).toBeUndefined()
    expect(output(total).value).toEqual([{ nature_mutation: 'Vente', n: 1, total: 125000 }])
  }, 90000)

  it('rejoue deux aperçus automatiques en respectant le LIMIT écrit par l’auteur', async () => {
    const base = sql('nombres', 'SELECT i FROM range(1000000000) t(i);')
    const next = sql(
      'selection',
      'WITH lignes AS (SELECT * FROM nombres) SELECT * FROM lignes LIMIT 12345;',
      base,
    )
    const total = sql('total', 'SELECT count(*) AS n FROM selection', next)
    const { session, output, run } = notebook(base, next, total)
    await session.run()
    expect(output(base).value).toHaveLength(50)
    expect(output(next).value).toHaveLength(50)
    expect(output(total).value).toEqual([{ n: 12345 }])
    expect(run.mock.calls.at(-1)?.[1]).toContain('LIMIT 12345')
    expect(run.mock.calls.at(-1)?.[1]).not.toMatch(/LIMIT (?:50|10000)\b/)
    expect(run.mock.calls.at(-1)?.[2]).toEqual({})
  }, 30000)

  it('garde une version complète lisible quand la suivante dépasse 2 Mio', async () => {
    const source = sql('ventes', 'SELECT 42 AS prix')
    const reader = sql('lecture', 'SELECT * FROM ventes', source)
    const { session, output } = notebook(source, reader)
    await session.run(source.id)
    const change = (cell: Cell, source: string) =>
      session.dispatch({ type: 'update', id: cell.id, patch: { source } })
    change(source, "SELECT i AS prix, repeat('é', 4096) AS titre FROM range(400) t(i)")
    await session.run(source.id)
    expect(output(source)).toMatchObject({ view: true, revision: 2 })
    change(reader, 'SELECT count(*) AS n FROM ventes')
    await session.run(reader.id)
    expect(output(reader).value).toEqual([{ n: 400 }])
    change(reader, 'SELECT * FROM ventes@v1')
    await session.run(reader.id)
    expect(output(reader).value).toEqual([{ prix: 42 }])
    change(reader, 'SELECT * FROM ventes@v2')
    await expect(session.run(reader.id)).rejects.toThrow()
    expect(output(reader).error).toMatch(/aperçu/)
  }, 30000)

  it('reconstruit une seule fois les vues partagées, respecte LIMIT et les entrées déclarées', async () => {
    const data = makeCell('data', 'prix', '[{"montant":2}]')
    const other = makeCell('data', 'autre', '[{"montant":3}]')
    const base = view(
      'calcul',
      'SELECT i * montant AS x FROM prix CROSS JOIN range(1000) t(i) ORDER BY i LIMIT 120;',
      data,
    )
    const a = view(
      'petits',
      'WITH lignes AS (SELECT * FROM calcul) SELECT * FROM lignes WHERE x < 200',
      base,
    )
    const b = view('grands', 'SELECT * FROM calcul WHERE x >= 200', base)
    const total = sql(
      'total',
      'SELECT (SELECT count(*) FROM petits) AS a, (SELECT count(*) FROM grands) AS b',
      a,
      b,
    )
    const { session, output, run } = notebook(data, other, base, a, b, total)
    await session.run()
    expect(output(total).value).toEqual([{ a: 100, b: 20 }])
    expect(run.mock.calls.at(-1)?.[1].match(/CREATE TEMP VIEW "calcul"/g)).toHaveLength(1)
    expect(run.mock.calls.at(-1)?.[2]).toEqual({ prix: [{ montant: 2 }] })
  }, 30000)

  it('joint une vue sur une version figée à la table courante sans confondre les noms qualifiés', async () => {
    const sales = makeCell('data', 'ventes', '[{"prix":10}]')
    const initial = view('origine', 'SELECT ventes.prix FROM ventes', sales)
    const delta = sql(
      'ecart',
      'SELECT ventes.prix - origine.prix AS ecart FROM ventes CROSS JOIN origine',
      sales,
      initial,
    )
    const { session, output } = notebook(sales, initial, delta)
    await session.run(sales.id)
    session.dispatch({
      type: 'update',
      id: initial.id,
      patch: { source: 'SELECT ventes.prix FROM ventes@v1' },
    })
    session.dispatch({ type: 'update', id: sales.id, patch: { source: '[{"prix":24}]' } })
    await session.run(delta.id)
    expect(output(delta).value).toEqual([{ ecart: 14 }])
    expect(session.registry.latest(initial.id)?.inputs).toEqual([{ cellId: sales.id, revision: 1 }])
    expect(session.registry.latest(delta.id)?.inputs).toEqual([
      { cellId: sales.id, revision: 2 },
      { cellId: initial.id, revision: 1 },
    ])
  }, 20000)

  it.each([true, false])(
    'ne transmet jamais un aperçu en guise de table, de version ou de cible d’écriture (vue explicite %s)',
    async (explicit) => {
      const source = (explicit ? view : sql)('ventes', 'SELECT * FROM range(10001)')
      const reader = sql('lecture', 'SELECT * FROM ventes', source)
      const script = makeCell('python', 'script', 'len(ventes)', [source.id])
      const { session, run, output } = notebook(source, reader, script)
      await session.run(source.id)
      for (const patch of [
        { source: 'UPDATE ventes SET x = 1' },
        { source: 'SELECT * FROM ventes@v1' },
        { source: 'SELECT * FROM ventes', engine: 'sqlite' as const },
      ]) {
        session.dispatch({ type: 'update', id: reader.id, patch })
        await expect(session.run(reader.id)).rejects.toThrow()
        expect(output(reader).error).toMatch(/vue DuckDB/)
      }
      if (explicit) {
        await expect(session.run(script.id)).rejects.toThrow(/environnement Podman avec Python/)
        expect(output(script)).toBeUndefined()
      } else {
        await expect(session.run(script.id)).rejects.toThrow()
        expect(output(script).error).toMatch(/vue DuckDB.*Utiliser comme vue/)
      }
      expect(run).toHaveBeenCalledTimes(1)
    },
    15000,
  )
})
