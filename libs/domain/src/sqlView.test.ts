import { describe, expect, it } from 'vitest'
import {
  applyCommand,
  openNotebook,
  planExecution,
  RevisionRegistry,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  sqlViewQuery,
  writableTable,
  type Cell,
  type Notebook,
} from './index'

const view: Cell = {
  id: 'v',
  type: 'sql',
  name: 'mutations',
  engine: 'duckdb',
  view: true,
  source: 'SELECT "No disposition" AS disposition FROM table_csv;',
  dependsOn: ['a'],
}
const doc: Notebook = {
  schemaVersion: 1,
  id: 'carnet',
  updatedAt: '2026-03-01T10:00:00Z',
  title: 'Ventes',
  cells: [
    { id: 'a', name: 'table_csv', type: 'data', source: '', delimited: 'csv', dependsOn: [] },
    view,
    {
      id: 't',
      type: 'sql',
      name: 'total',
      engine: 'duckdb',
      source: 'SELECT count(*) FROM mutations',
      dependsOn: ['v'],
    },
  ],
}

describe('Vues DuckDB du carnet', () => {
  it('conserve la définition et les liens dans les trois formats de partage', () => {
    for (const serialize of [serializeNotebook, serializeTemplate, serializeApplication]) {
      const { notebook } = openNotebook(serialize(doc))
      expect(notebook.cells[1]).toEqual(view)
      expect(planExecution(notebook, 't')).toEqual(['a', 'v', 't'])
    }
  })

  it('invalide les lecteurs dans les deux sens et accepte une requête en cours de saisie', () => {
    const table = applyCommand(doc, { type: 'update', id: 'v', patch: { view: undefined } })
    expect(table.notebook.cells[1]).not.toHaveProperty('view')
    expect(table.event.invalidated).toEqual(['v', 't'])
    const edited = applyCommand(table.notebook, {
      type: 'update',
      id: 'v',
      patch: { view: true, source: 'WITH' },
    })
    expect(edited.notebook.cells[1]).toMatchObject({ view: true, source: 'WITH' })
    expect(edited.event.invalidated).toEqual(['v', 't'])
  })

  it('retire le mode vue lors d’une conversion et le rétablit explicitement', () => {
    const { notebook } = applyCommand(doc, {
      type: 'convert',
      id: 'v',
      to: 'python',
      source: '42',
      dependsOn: [],
    })
    expect(notebook.cells[1]).not.toHaveProperty('view')
    const restored = applyCommand(notebook, {
      type: 'convert',
      id: 'v',
      to: 'sql',
      engine: 'duckdb',
      view: true,
      source: view.source,
      dependsOn: ['a'],
    })
    expect(restored.notebook.cells[1]).toEqual(view)
  })

  it.each([
    { engine: 'sqlite' },
    { engine: undefined },
    { type: 'data', engine: undefined },
    { view: false },
    { view: 'true' },
  ])('refuse une vue invalide à l’import (%j)', (patch) => {
    expect(() => openNotebook(JSON.stringify({ ...doc, cells: [{ ...view, ...patch }] }))).toThrow(/vue/)
  })

  it('conserve la provenance sans publier l’aperçu comme une table modifiable ou interrogeable', () => {
    const registry = new RevisionRegistry()
    const inputs = [{ cellId: 'a', revision: 3 }]
    const preview = { value: [{ disposition: 12 }], ms: 1 }
    const revision = registry.record(view, preview, inputs)
    expect(revision).toMatchObject({
      view: true,
      inputs,
      summary: 'Aperçu de la vue, 1 ligne',
      value: preview.value,
    })
    expect(revision.tabular).toBeUndefined()
    expect(writableTable(view)).toBe(false)
    expect(() =>
      registry.recordMutation(view, doc.cells[2], preview, [{ cellId: 'v', revision: 1 }], 'UPDATE'),
    ).toThrow(/lecture seule/)
    expect(() => registry.recordMutation(doc.cells[0], view, preview, inputs, 'DELETE')).toThrow(
      /lecture seule/,
    )
    expect(() =>
      registry.recordMutation(
        { ...view, view: undefined },
        doc.cells[2],
        preview,
        [{ cellId: 'v', revision: 1 }],
        'UPDATE',
      ),
    ).toThrow(/Relancez/)
    expect(registry.history()).toHaveLength(1)
  })
})

describe('Définition en lecture seule', () => {
  it('retire uniquement le point-virgule terminal, sans toucher aux commentaires ou au SQL', () => {
    const source = `-- UPDATE
      WITH t AS (SELECT 'l''été;' AS "delete", $$;$$ AS note FROM ventes@v1)
      /* étapes /* ; */ */ SELECT [1, 2], ['] ;'], "delete" FROM t`
    expect(sqlViewQuery(source + '; -- suite')).toBe(source + ' -- suite')
    expect(sqlViewQuery(source)).toBe(source)
    expect(sqlViewQuery(view.source)).toBe(view.source.slice(0, -1))
  })

  it.each([
    '',
    '-- SELECT',
    'CREATE VIEW v AS SELECT 1',
    'UPDATE t SET x = 1',
    'WITH t AS (SELECT 2) INSERT INTO v SELECT * FROM t',
    'WITH t AS (DELETE FROM v RETURNING *) SELECT * FROM t',
    'SELECT * INTO v FROM t',
    'SELECT 1; /* note */ SELECT 2',
    'SELECT 1); DELETE FROM t; SELECT (1',
    'SELECT 1 UNION SELECT (2',
    'SELECT (1; SELECT 2)',
  ])('refuse une définition non composable (%s)', (source) => {
    expect(() => sqlViewQuery(source)).toThrow(/SELECT/)
  })
})
