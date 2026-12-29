import { describe, expect, it } from 'vitest'
import {
  applyCommand,
  openNotebook,
  RevisionRegistry,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  type Cell,
  type Notebook,
} from './index'

const tableId = 'be1f'.repeat(16)
const accessKey = crypto.randomUUID()
const sales: Cell = {
  id: 'a',
  name: 'ventes',
  type: 'data',
  delimited: 'csv',
  source: '',
  dependsOn: [],
  lakeId: tableId,
}
const count: Cell = {
  id: 'b',
  name: 'total',
  type: 'sql',
  engine: 'duckdb',
  source: 'SELECT count(*) FROM ventes@v7',
  dependsOn: ['a'],
}
const doc: Notebook = {
  id: 'carnet',
  title: 'Ventes',
  updatedAt: '2026-03-01T10:00:00Z',
  schemaVersion: 1,
  cells: [sales, count],
}

describe('Référence publique à une table versionnée', () => {
  it.each([
    { delimited: 'csv' },
    { delimited: 'tsv' },
    { parquet: true, delimited: undefined },
  ] as const)('conserve uniquement la référence publique pour %j', (format) => {
    const source = { ...sales, ...format, accessKey }
    for (const serialize of [serializeNotebook, serializeTemplate, serializeApplication]) {
      const json = serialize({ ...doc, cells: [source, count] })
      expect(json).not.toContain(accessKey)
      const { notebook } = openNotebook(json)
      expect(notebook.cells[0].lakeId).toBe(tableId)
      expect(notebook.cells[1]).toEqual(count)
    }
  })

  it('invalide les lecteurs au passage du fichier à la table et inversement', () => {
    const update = (book: Notebook, lakeId?: string) =>
      applyCommand(book, { type: 'update', id: sales.id, patch: { lakeId } })
    const detached = update(doc)
    expect(detached.event.invalidated).toEqual(['a', 'b'])
    expect(detached.notebook.cells[0]).not.toHaveProperty('lakeId')
    const attached = update(detached.notebook, tableId)
    expect(attached.event.invalidated).toEqual(['a', 'b'])
    expect(attached.notebook.cells).toEqual(doc.cells)
    expect(() => update(doc, accessKey)).toThrow(/versionnée/)
    expect(() =>
      applyCommand(doc, { type: 'update', id: count.id, patch: { lakeId: tableId } }),
    ).toThrow(/versionnée/)
  })

  it('détache la table lors de la conversion de sa source', () => {
    const { notebook } = applyCommand(doc, {
      type: 'convert',
      id: sales.id,
      to: 'data',
      source: '[]',
      dependsOn: [],
    })
    expect(notebook.cells[0]).not.toHaveProperty('lakeId')
    expect(notebook.cells[0]).not.toHaveProperty('delimited')
  })

  it.each([
    { lakeId: tableId.toUpperCase() },
    { lakeId: null },
    { lakeId: '' },
    { delimited: undefined },
    { delimited: undefined, type: 'sql' },
  ])('refuse une référence invalide à l’ouverture (%j)', (patch) => {
    const json = JSON.stringify({ ...doc, cells: [{ ...sales, ...patch }, count] })
    expect(() => openNotebook(json)).toThrow(/versionnée/)
  })
})

describe('Instantané de table lu pendant le calcul', () => {
  const output = { value: [{ nb: 5 }], ms: 1 }

  it('distingue la révision du calcul de la version de table, même après éviction', () => {
    const registry = new RevisionRegistry(0)
    const lake = { tableId, version: 7, accessKey }
    const source = registry.record(sales, output, [], { lake })
    const result = registry.record(count, output, [{ cellId: sales.id, revision: source.revision }], {
      lake,
    })
    expect(source.tabular).toBeUndefined()
    expect(source.summary).toBe('Aperçu de la table DuckLake, 1 ligne')
    expect(result.tabular).toBe(true)
    expect(result.summary).toBe('1 ligne')
    lake.version++
    for (const revision of registry.history()) {
      expect(revision.revision).toBe(1)
      expect(revision.available).toBe(false)
      expect(revision.lake).toEqual({ tableId, version: 7 })
    }
    expect(JSON.stringify(registry.history())).not.toContain(accessKey)
  })

  it('refuse une table différente, une clé privée ou une version invalide', () => {
    const registry = new RevisionRegistry()
    expect(() =>
      registry.record(count, output, [], { lake: { tableId: accessKey, version: 1 } }),
    ).toThrow(/DuckLake/)
    for (const lake of [
      { tableId: '4'.repeat(64), version: 1 },
      { tableId: accessKey, version: 1 },
      { tableId, version: 0 },
      { tableId, version: 1.5 },
      { tableId, version: 2 ** 53 },
    ])
      expect(() => registry.record(sales, output, [], { lake })).toThrow(/DuckLake/)
    expect(registry.history()).toEqual([])
  })
})
