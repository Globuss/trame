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
    expect(run).toHaveBeenLastCalledWith('duckdb', sql.source, {}, false, undefined, {
      [cell.name]: file,
    })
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
    expect(run).toHaveBeenLastCalledWith('duckdb', sql.source, {}, false, undefined, {
      [cell.name]: small,
    })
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
  await expect(
    readImport(file, blank('Test', [data]), { index: 0, replace: data.id }, reader, true),
  ).rejects.toThrow(/liaisons/)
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
