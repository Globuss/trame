import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultParameter, openNotebook, serializeNotebook, type Cell } from '@trame/domain'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import type { ExecutionPort } from '@/runners/application/execution'
import { exportRegistry } from './registry-export'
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

function notebook(...cells: Cell[]) {
  const run = vi.fn<ExecutionPort['run']>((_, source, inputs, _interactive, _bindings, files) =>
    runDuckDB(source, inputs, files),
  )
  const session = new Session(blank('Test', cells), false, { run, dispose() {} })
  const output = (cell: Cell) => session.snapshot().results[cell.id]
  const edit = (cell: Cell, source: string) =>
    session.dispatch({ type: 'update', id: cell.id, patch: { source } })
  return { session, run, output, edit }
}

describe('Écritures versionnées avec DuckDB', () => {
  beforeEach(() => vi.stubGlobal('Worker', DuckWorker))
  afterEach(() => vi.unstubAllGlobals())

  it('rejoue le carnet de démonstration de 10 à 20 % sans cumuler les remises', async () => {
    const file = new URL('../../../../exemples/remise-versionnee.trame.json', import.meta.url)
    const { cells } = openNotebook(readFileSync(file, 'utf8')).notebook
    const { session, run, edit, output } = notebook(...cells)
    const param = cells.find((c) => c.name === 'remise')!
    const table = cells.find((c) => c.name === 'tarifs')!
    const prices = cells.find((c) => c.name === 'prix_remises')!
    await session.run()
    expect(output(prices).value).toContainEqual({ article: 'Fauteuil', prix_eur: 90 })
    edit(param, JSON.stringify({ ...JSON.parse(param.source), value: 20 }))
    await session.refresh()
    run.mockClear()
    await session.refresh()
    expect(run).not.toHaveBeenCalled()
    expect(output(prices).value).toContainEqual({ article: 'Fauteuil', prix_eur: 80 })
    expect(session.registry.get(table.id, 1)?.value).toContainEqual({
      article: 'Fauteuil',
      prix_eur: 100,
    })
  }, 15000)

  it('publie v5 après UPDATE sur un agrégat de fichier lié et conserve la lecture de v4', async () => {
    const file: Cell = { ...makeCell('data', 'table_csv', ''), delimited: 'csv' }
    const source = sql(
      'requete_table_csv',
      'SELECT "Nature culture" AS Nature, COUNT(*) AS nb FROM "table_csv" AS t GROUP BY "Nature culture";',
      file,
    )
    const update = sql(
      'correction',
      "UPDATE requete_table_csv SET Nature = 'LOL' WHERE Nature = 'L';",
      source,
      file,
    )
    const reader = sql('actuel', 'SELECT * FROM requete_table_csv ORDER BY Nature', source)
    const frozen = sql('avant', '', source)
    const { session, run, output, edit } = notebook(file, source, update, reader, frozen)
    await session.attachFile(file, new File(['Nature culture,id\nL,1\nP,2\nL,3\n'], 'privé.csv'), 0)
    for (let i = 0; i < 4; i++) await session.run(source.id)
    edit(frozen, 'SELECT * FROM requete_table_csv@v4 ORDER BY Nature')
    await session.run(frozen.id)
    const before = output(frozen)
    await session.run(reader.id)
    run.mockClear()
    await session.run(update.id)
    expect(run).toHaveBeenCalledTimes(1)
    expect(output(reader).stale).toBe(true)
    expect(output(frozen)).toBe(before)
    expect(before.value).toEqual([
      { Nature: 'L', nb: 2 },
      { Nature: 'P', nb: 1 },
    ])
    expect(output(source).revision).toBe(5)
    expect(output(update).value).toEqual({
      table: source.name,
      operation: 'UPDATE',
      previousRevision: 4,
      revision: 5,
      rows: 2,
    })
    expect(session.registry.latest(source.id)).toMatchObject({
      inputs: [
        { cellId: source.id, revision: 4 },
        { cellId: file.id, revision: 1 },
      ],
      mutation: { writerId: update.id, writerRevision: 1, operation: 'UPDATE' },
    })
    expect(session.registry.get(source.id, 4)?.value).toContainEqual({ Nature: 'L', nb: 2 })
    await session.run(reader.id)
    expect(output(reader).value).toEqual([
      { Nature: 'LOL', nb: 2 },
      { Nature: 'P', nb: 1 },
    ])
    await session.run(frozen.id)
    expect(output(frozen).value).toEqual(before.value)
    expect(output(file).revision).toBe(1)
    const metadata = exportRegistry(session.registry)
    expect(JSON.parse(metadata)).toContainEqual(
      expect.objectContaining({
        cellId: source.id,
        revision: 5,
        mutation: output(update).mutation,
      }),
    )
    expect(metadata + JSON.stringify(session.snapshot().log)).not.toMatch(
      /LOL|privé|SET Nature|Nature culture/,
    )
    expect(serializeNotebook(session.snapshot().doc)).not.toContain('previousRevision')
  }, 30000)

  it('réutilise une sélection vide avec ses types, même si les colonnes ont depuis changé', async () => {
    const table = sql(
      'ventes',
      `SELECT 5::INTEGER AS "No voie", 1.99::DECIMAL(14,2) AS prix,
      DATE '2026-01-01' AS jour, true AS actif, 'gare' AS "lib""elle" WHERE FALSE`,
    )
    const reader = sql('bilan', 'SELECT count(prix) AS n FROM ventes', table)
    const { session, edit, output } = notebook(table, reader)
    await session.run(reader.id)
    expect(output(reader).value).toEqual([{ n: 0 }])
    expect(output(table).emptySchema).toEqual([
      { name: 'No voie', type: 'INTEGER' },
      { name: 'prix', type: 'DECIMAL(14,2)' },
      { name: 'jour', type: 'DATE' },
      { name: 'actif', type: 'BOOLEAN' },
      { name: 'lib"elle', type: 'VARCHAR' },
    ])
    edit(table, 'SELECT 42 AS total')
    await session.run(table.id)
    edit(reader, 'SELECT * FROM ventes@v1')
    await session.run(reader.id)
    expect(output(reader).value).toEqual([])
    expect(output(reader).emptySchema).toEqual(session.registry.get(table.id, 1)?.emptySchema)
    expect(output(table).emptySchema).toBeUndefined()
  }, 15000)

  it('conserve les colonnes après DELETE et réinsère depuis une ancienne version de la même table', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10,"libellé":"test"}]')
    const remove = sql('vider', 'DELETE FROM ventes -- toutes les lignes', table)
    const insert = sql('ajouter', '', table)
    const reader = sql('quantite', '', table)
    const { session, edit, output } = notebook(table, remove, insert, reader)
    await session.run(remove.id)
    expect(output(table).value).toEqual([])
    edit(insert, 'INSERT INTO "ventes" SELECT prix + 1, "libellé" FROM ventes@v1')
    await session.run(insert.id)
    expect(output(table).value).toEqual([{ prix: 11, libellé: 'test' }])
    expect(session.registry.latest(table.id)?.inputs).toEqual(
      [2, 1].map((revision) => ({ cellId: table.id, revision })),
    )
    edit(reader, 'SELECT COUNT(prix) AS n FROM ventes VERSION AS OF 2')
    await session.refresh()
    expect(output(reader).value).toEqual([{ n: 0 }])
    expect(output(table).revision).toBe(3)
    expect(output(remove).stale).toBeFalsy()
    expect(output(insert).stale).toBeFalsy()
    await session.run(table.id)
    expect(output(table)).toMatchObject({ revision: 4, value: [{ prix: 10, libellé: 'test' }] })
    expect(session.registry.get(table.id, 3)?.value).toEqual([{ prix: 11, libellé: 'test' }])
  }, 15000)

  it('laisse la cible et les autres lecteurs intacts après erreur, annulation ou résultat invalide', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const reader = sql('lecture', 'SELECT * FROM ventes', table)
    const write = sql('modifier', 'UPDATE ventes SET prix = inconnu', table)
    const { session, output, run } = notebook(table, reader, write)
    await session.run(reader.id)
    const source = output(table),
      read = output(reader)
    await expect(session.run(write.id)).rejects.toThrow()
    expect(output(write).error).toMatch(/inconnu/)
    run.mockResolvedValueOnce({ value: 123, stdout: '' })
    await expect(session.run(write.id)).rejects.toThrow()
    run.mockResolvedValueOnce({ value: [{ prix: 12 }], stdout: '' })
    const pending = session.run(write.id)
    session.stop()
    await pending
    expect(output(table)).toBe(source)
    expect(output(reader)).toBe(read)
    expect(session.registry.history(write.id)).toHaveLength(0)
    expect(session.registry.history(table.id)).toHaveLength(1)
  }, 10000)

  it('ne transmet jamais de lecture périmée à un script exécuté après une écriture', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const read = sql('lecture', 'SELECT * FROM ventes', table)
    const update = sql('modifier', 'UPDATE ventes SET prix = 12', table)
    const script = makeCell('python', 'comparatif', 'print(lecture)', [read.id, table.id])
    const { session, run, output } = notebook(table, read, update, script)
    run
      .mockResolvedValueOnce({ value: [{ prix: 10 }], stdout: '' })
      .mockResolvedValueOnce({ value: [{ prix: 12 }], stdout: '' })
    await expect(session.run()).rejects.toThrow(/entrée a changé/)
    expect(run).toHaveBeenCalledTimes(2)
    expect(output(script).error).toContain('lecture')
    run
      .mockResolvedValueOnce({ value: [{ prix: 12 }], stdout: '' })
      .mockResolvedValueOnce({ value: 12, stdout: '' })
    await session.refresh()
    expect(run.mock.calls.at(-1)?.[2]).toEqual({ lecture: [{ prix: 12 }], ventes: [{ prix: 12 }] })
    expect(output(table).revision).toBe(2)
  })

  it('garde le même nombre de lignes après deux exécutions complètes du carnet', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const insert = sql('ajout', 'INSERT INTO ventes VALUES (12)', table)
    const { session, output } = notebook(table, insert)
    await session.run()
    await session.run()
    expect(output(table)).toMatchObject({ revision: 4, value: [{ prix: 10 }, { prix: 12 }] })
    expect(output(insert).mutation).toMatchObject({
      previousRevision: 3,
      revision: 4,
      writerRevision: 2,
    })
  }, 10000)

  it('ne rejoue pas un INSERT lorsque sa lecture intermédiaire est actualisée', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const read = sql('lecture', 'SELECT * FROM ventes', table)
    const insert = sql('ajout', 'INSERT INTO ventes SELECT * FROM lecture', table, read)
    const { session, run, output } = notebook(table, read, insert)
    await session.run()
    const receipt = output(insert)
    expect(session.refreshPlan(table.id)).toEqual([read.id])
    run.mockClear()
    await session.refreshDependents(table.id)
    await session.refresh()
    await session.refresh()
    expect(run).toHaveBeenCalledTimes(1)
    expect(output(read).value).toHaveLength(2)
    expect(output(table).value).toHaveLength(2)
    expect(output(insert)).toBe(receipt)
    expect(session.refreshPlan(table.id)).toEqual([])
    // Une relance explicite de la cellule reste une nouvelle opération.
    await session.run(insert.id)
    expect(output(table).value).toHaveLength(4)
    expect(output(table).revision).toBe(3)
    await session.run()
    expect(output(table).value).toHaveLength(2)
  }, 20000)

  it('reconstruit uniquement la table concernée si le paramètre d’une écriture change', async () => {
    const amount = (value: number) => JSON.stringify({ ...defaultParameter('number', 'Montant'), value })
    const param = makeCell('parameter', 'montant', amount(2))
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const other = makeCell('data', 'autres', '[{"prix":1}]')
    const first = sql('ajout', 'INSERT INTO ventes VALUES (5)', table)
    const second = sql(
      'hausse',
      'UPDATE ventes SET prix = prix + (SELECT value FROM montant)',
      table,
      param,
    )
    const { session, edit, output } = notebook(param, table, other, first, second)
    await session.refresh()
    const previous = output(other)
    expect(output(table).value).toEqual([{ prix: 12 }, { prix: 7 }])
    edit(param, amount(3))
    await session.refresh()
    expect(output(table).value).toEqual([{ prix: 13 }, { prix: 8 }])
    expect(output(other)).toBe(previous)
    expect(session.registry.get(table.id, 3)?.value).toEqual([{ prix: 12 }, { prix: 7 }])
    await session.refresh()
    expect(output(table).revision).toBe(6)
  }, 15000)

  it('ne rejoue pas implicitement une écriture éditée pour actualiser une seule branche', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const insert = sql('ajout', 'INSERT INTO ventes VALUES (15)', table)
    const { session, run, edit, output } = notebook(table, insert)
    await session.run()
    edit(insert, 'INSERT INTO ventes VALUES (18)')
    run.mockClear()
    await expect(session.refreshDependents(table.id)).rejects.toThrow(/déjà modifiée/)
    expect(run).not.toHaveBeenCalled()
    expect(output(table).value).toEqual([{ prix: 10 }, { prix: 15 }])
    await session.refresh()
    expect(output(table).value).toEqual([{ prix: 10 }, { prix: 18 }])
  }, 10000)

  it('détecte une version détachée après export avant de lancer les écritures du carnet', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const insert = sql('ajout', 'INSERT INTO ventes VALUES (12)', table)
    const read = sql('avant', 'SELECT * FROM ventes@v1', table)
    const exported = serializeNotebook(blank('Ventes', [table, insert, read]))
    const { session, run, output } = notebook(...openNotebook(exported).notebook.cells)
    await expect(session.run()).rejects.toThrow(/Résultats SQL à relier/)
    expect(run).not.toHaveBeenCalled()
    expect(session.registry.history()).toEqual([])
    await session.run(table.id)
    session.sqlHistory.reconnect(read)
    await session.refresh()
    expect(output(table).value).toHaveLength(2)
    expect(output(read).value).toEqual([{ prix: 10 }])
  }, 10000)

  it('explique comment lire une table vidée ou publier une écriture depuis SQLite', async () => {
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const remove = sql('effacer', 'DELETE FROM ventes', table)
    const read = makeCell('sql', 'lecture', 'SELECT prix FROM ventes', [table.id])
    const { session, run, output, edit } = notebook(table, remove, read)
    run.mockResolvedValueOnce({ value: [], stdout: '' })
    await session.run(remove.id)
    await expect(session.run(read.id)).rejects.toThrow(/Table vide/)
    expect(output(read).diagnostic?.hint).toContain('DuckDB')
    edit(read, 'INSERT INTO ventes VALUES (50)')
    await expect(session.run(read.id)).rejects.toThrow(/DuckDB/)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('refuse les écritures sur un fichier, une version figée ou une table sans liaison', async () => {
    const file: Cell = { ...makeCell('data', 'fichier', ''), delimited: 'csv' }
    const table = makeCell('data', 'ventes', '[{"prix":10}]')
    const write = sql('retirer', 'DELETE FROM fichier', file, table)
    const { session, run, edit, output } = notebook(file, table, write)
    run.mockResolvedValueOnce({ value: [{ prix: 10 }], stdout: '' })
    await session.attachFile(file, new File(['prix\n10'], 'test.csv'), 0)
    run.mockClear()
    await expect(session.run(write.id)).rejects.toThrow()
    expect(output(write).error).toMatch(/fichier lié/)
    edit(write, 'DELETE FROM ventes@v1')
    await expect(session.run(write.id)).rejects.toThrow()
    expect(output(write).error).toMatch(/lecture seule/)
    edit(write, 'INSERT INTO autre VALUES (1)')
    await expect(session.run(write.id)).rejects.toThrow()
    expect(output(write).error).toMatch(/Liez/)
    expect(run).not.toHaveBeenCalled()
  })
})
