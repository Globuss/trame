import { expect, it, vi } from 'vitest'
import {
  type Cell,
  parseNotebook,
  serializeNotebook,
  serializeTemplate,
  serializeApplication,
} from '@trame/domain'
import { blank, makeCell } from '@/lib/templates'
import { Session } from '@/lib/session'
import { displayValue } from '@/lib/dynamic'
import { isQueryVersion } from '@/lib/sql-query'
import { exportRegistry } from '@/lib/registry-export'
import { exportJupyter, importJupyter } from '@/lib/jupyter'
import { LocalReader } from '@/imports/reader'
import { acceptedFiles, readImport } from './fileImport'
import { planInsertion } from './cellPlans'

function largeCsv() {
  const file = new File(['nature\nL'], 'prive.csv')
  Object.defineProperty(file, 'size', { value: 200 * 1024 * 1024 })
  return file
}

it.each(['', '[]', '[{"produit":"A","ventes":10}]'])(
  'charge un CSV de 200 Mio sur place dans une cellule Données de contenu %j',
  async (source) => {
    const data = makeCell('data', 'ventes', source)
    const doc = blank('Carnet', [data])
    const file = largeCsv()
    const reader = new LocalReader()
    const opened = vi.spyOn(reader, 'open')
    const result = await readImport(file, doc, { index: 0, replace: data.id }, reader)
    expect(opened).not.toHaveBeenCalled()
    if (result.kind !== 'linked') throw new Error('Une liaison est attendue.')
    expect(result.beside).toBeUndefined()
    const run = vi.fn(async () => ({ value: [{ nature: 'L' }], stdout: '' }))
    const session = new Session(doc, false, { run, dispose: vi.fn() })
    await session.attachFile(result.cell, file, result.index)
    expect(session.snapshot().doc.cells).toEqual([{ ...data, source: '', delimited: 'csv' }])
    expect(session.linkedFile(data.id)).toBe(file)
    expect(serializeNotebook(session.snapshot().doc)).not.toMatch(/prive|nature|produit/)
    session.undo()
    expect(session.snapshot().doc.cells).toEqual([data])
    expect(session.hasFile(data.id)).toBe(false)
  },
)

it('garde la table et ses résultats si le fichier échoue, puis relie la lecture DuckDB au fichier complet', async () => {
  const { cell: data } = planInsertion({ doc: blank(), results: {} }, 'data', 0)
  const query = makeCell('sql', 'compte', 'SELECT count(*) FROM ' + data.name, [data.id])
  query.engine = 'duckdb'
  const doc = blank('Test', [data, query])
  const file = largeCsv()
  const result = await readImport(file, doc, { index: 0, replace: data.id }, new LocalReader())
  if (result.kind !== 'linked') throw new Error('Une liaison est attendue.')
  expect(result.beside).toBeUndefined()
  const run = vi.fn(async () => ({ value: [{ n: 42 }], stdout: '' }))
  const session = new Session(doc, false, { run, dispose: vi.fn() })
  await session.run(query.id)
  const before = session.snapshot()
  run.mockRejectedValueOnce(new Error('CSV invalide'))
  await expect(session.attachFile(result.cell, file, 0)).rejects.toThrow('CSV invalide')
  expect(session.snapshot().doc).toBe(before.doc)
  expect(session.snapshot().results).toBe(before.results)
  expect(session.hasFile(data.id)).toBe(false)
  await session.attachFile(result.cell, file, 0)
  expect(session.snapshot().results[query.id].stale).toBe(true)
  await session.run(query.id)
  expect(run).toHaveBeenLastCalledWith(
    'duckdb',
    query.source,
    {},
    false,
    undefined,
    {
      [data.name]: file,
    },
    true,
    undefined,
  )
})

it.each([
  ['sqlite', 'SELECT * FROM ventes'],
  ['duckdb', 'UPDATE ventes SET prix = 10'],
  ['duckdb', 'SELECT * FROM ventes@v1'],
  ['python', 'len(ventes)'],
] as const)('propose une cellule voisine sans modifier les entrées de %s (%s)', async (engine, sql) => {
  const data = makeCell('data', 'ventes', '')
  const consumer = makeCell(engine === 'python' ? 'python' : 'sql', 'calcul', sql, [data.id])
  if (engine !== 'python') consumer.engine = engine
  const doc = blank('Test', [data, consumer])
  const file = largeCsv()
  const result = await readImport(file, doc, { index: 0, replace: data.id }, new LocalReader())
  if (result.kind !== 'linked') throw new Error('Une liaison est attendue.')
  expect(result.beside).toEqual({ table: 'ventes', consumer: 'calcul' })
  expect(result.cell.id).not.toBe(data.id)
  const run = vi.fn(async () => ({ value: [{ nature: 'L' }], stdout: '' }))
  const session = new Session(doc, false, { run, dispose: vi.fn() })
  await expect(session.attachFile({ ...data, delimited: 'csv' }, file, 0)).rejects.toThrow('calcul')
  expect(run).not.toHaveBeenCalled()
  await session.attachFile(result.cell, file, result.index)
  expect(session.snapshot().doc.cells).toEqual([data, result.cell, consumer])
})

it.each(['csv', 'tsv'] as const)(
  'lie directement un %s de 200 Mio et réserve l’aperçu à l’affichage',
  async (format) => {
    const note = makeCell('markdown', 'note', '')
    const doc = blank('Mesures', [note])
    const file = new File(['secret'], 'dossier-prive.' + format.toUpperCase())
    Object.defineProperty(file, 'size', { value: 200 * 1024 * 1024 })
    const reader = new LocalReader()
    const opened = vi.spyOn(reader, 'open')
    const buffered = vi.spyOn(file, 'arrayBuffer')
    const result = await readImport(file, doc, { index: 0, replace: note.id }, reader)
    expect(opened).not.toHaveBeenCalled()
    expect(buffered).not.toHaveBeenCalled()
    if (result.kind !== 'linked') throw new Error('Une liaison est attendue.')
    const { cell, index } = result
    expect(cell).toMatchObject({ id: note.id, name: 'table_' + format, delimited: format, source: '' })
    const sample = [{ a: 7 }]
    const run = vi.fn(async (_language: string, sql: string) => ({
      value: sql.includes('LIMIT 50') ? sample : [{ total: 1200000 }],
      stdout: '',
    }))
    const book = new Session(doc, false, { run, dispose: vi.fn() })
    await book.attachFile(cell, file, index)
    expect(book.hasFile(cell.id)).toBe(true)
    expect(book.snapshot().doc.cells[0]).toMatchObject(cell)
    expect(displayValue(book.snapshot().doc, book.snapshot().results, cell.name)).toBe(
      '7 dans l’aperçu ' + format.toUpperCase(),
    )
    expect(isQueryVersion(book.registry.latest(cell.id))).toBe(false)
    const { cell: sql } = planInsertion(book.snapshot(), 'sql', 1)
    expect(sql.engine).toBe('duckdb')
    sql.source = 'SELECT sum(a) AS total FROM ' + cell.name
    book.dispatch({ type: 'insert', cell: sql, index: 1 })
    await book.run(sql.id)
    expect(run).toHaveBeenLastCalledWith(
      'duckdb',
      sql.source,
      {},
      false,
      undefined,
      {
        [cell.name]: file,
      },
      true,
      undefined,
    )
    expect(book.snapshot().results[sql.id].value).toEqual([{ total: 1200000 }])
    expect(book.registry.latest(sql.id)?.inputs).toEqual([{ cellId: cell.id, revision: 1 }])
    const current = book.snapshot().doc
    for (const text of [
      serializeNotebook(current),
      serializeTemplate(current),
      serializeApplication(current),
      exportJupyter(current),
      exportRegistry(book.registry),
    ]) {
      expect(text).not.toMatch(/dossier-prive|secret|1200000/)
    }
    expect(importJupyter(exportJupyter(current), 'test.ipynb').doc).toEqual(current)
    const reopened = new Session(parseNotebook(serializeNotebook(current)), false, {
      run,
      dispose: vi.fn(),
    })
    expect(reopened.hasFile(cell.id)).toBe(false)
    await expect(reopened.run(sql.id)).rejects.toThrow(cell.name)
    expect(acceptedFiles(cell)).toBe('.' + format)
    const small = new File(['a\n3'], 'autre.' + format)
    const replacement = await readImport(small, current, { index: 0, replace: cell.id }, reader)
    expect(replacement).toMatchObject({ kind: 'linked', cell })
    await book.attachFile(cell, small, 0)
    expect(book.refreshPlan(cell.id)).toEqual([sql.id])
    await book.refreshDependents(cell.id)
    expect(run).toHaveBeenLastCalledWith(
      'duckdb',
      sql.source,
      {},
      false,
      undefined,
      {
        [cell.name]: small,
      },
      true,
      undefined,
    )
    expect(book.registry.latest(sql.id)?.inputs).toEqual([{ cellId: cell.id, revision: 2 }])
  },
)

it('propose la liaison sur demande pour un petit CSV et conserve le chemin intégré par défaut', async () => {
  const reader = new LocalReader()
  const file = new File(['article;prix\nTable;99'], 'tarifs.csv')
  const doc = blank()
  expect(await readImport(file, doc, { index: 0 }, reader)).toMatchObject({ kind: 'tables' })
  expect(await readImport(file, doc, { index: 0 }, reader, true)).toMatchObject({
    kind: 'linked',
    cell: { delimited: 'csv' },
  })
  const data = makeCell('data', 'valeurs', '[]')
  expect(
    await readImport(file, blank('Test', [data]), { index: 0, replace: data.id }, reader, true),
  ).toMatchObject({
    kind: 'linked',
    cell: { id: data.id, name: data.name, delimited: 'csv', source: '' },
  })
  const csv: Cell = { ...data, source: '', delimited: 'csv' }
  const other = new File(['a\n1'], 'valeurs.tsv')
  await expect(
    readImport(other, blank('Test', [csv]), { index: 0, replace: csv.id }, reader),
  ).rejects.toThrow(/CSV/)
  for (const patch of [
    { source: 'contenu' },
    { parquet: true },
    { type: 'markdown' },
    { delimited: 'url' },
  ]) {
    expect(() => parseNotebook(JSON.stringify(blank('Test', [{ ...csv, ...patch } as Cell])))).toThrow()
  }
})
