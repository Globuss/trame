import { describe, expect, it } from 'vitest'
import {
  anomaliesSql,
  applyCommand,
  defaultQuality,
  disabledSources,
  openNotebook,
  parseQuality,
  planExecution,
  qualitySql,
  RevisionRegistry,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  sqlTables,
  sqlViewQuery,
  writableTable,
  type Cell,
  type Notebook,
  type QualityRule,
} from './index'

const tableId = 'c'.repeat(64)
const sales: Cell = {
  id: 's',
  type: 'data',
  name: 'ventes',
  source: '',
  dependsOn: [],
  delimited: 'csv',
  lakeId: tableId,
}
const quality: Cell = {
  id: 'c',
  type: 'quality',
  name: 'controle',
  source: JSON.stringify({ ...defaultQuality, column: 'Date' }),
  dependsOn: [sales.id],
}
const doc: Notebook = {
  schemaVersion: 1,
  id: 'qualite',
  updatedAt: '2026-01-19T12:00:00Z',
  title: 'Ventes',
  cells: [quality, sales],
}

describe('Cellule de contrôle qualité', () => {
  it('suit la table et conserve sa règle à la réouverture et dans les modèles', () => {
    for (const serialize of [serializeNotebook, serializeTemplate, serializeApplication]) {
      const { notebook } = openNotebook(serialize(doc))
      expect(notebook.cells[0]).toEqual(quality)
      expect(planExecution(notebook, quality.id)).toEqual(['s', 'c'])
    }
    const disabled = applyCommand(doc, { type: 'update', id: sales.id, patch: { disabled: true } })
    expect(disabled.event.invalidated).toEqual(['s', 'c'])
    expect(disabledSources(disabled.notebook).get('c')?.id).toBe('s')
    const detached = applyCommand(doc, { type: 'remove', id: sales.id })
    expect(detached.notebook.cells[0]).toEqual({ ...quality, dependsOn: [] })
  })

  it('n’accepte qu’une source de données et interdit le remplacement de texte brut', () => {
    const note: Cell = { id: 'n', type: 'markdown', name: 'note', source: '', dependsOn: [] }
    const attach = (dependsOn: string[]) =>
      serializeNotebook({ ...doc, cells: [sales, note, { ...quality, dependsOn }] })
    expect(() => attach(['n'])).toThrow(/tableau/)
    expect(() => attach(['s', 'n'])).toThrow(/seule source/)
    expect(() =>
      applyCommand(doc, { type: 'replace', changes: [{ id: quality.id, source: '{}' }] }),
    ).toThrow(/réglages/)
  })

  it('attribue la version lue à DuckDB et protège le résultat contre les mutations SQL', () => {
    const registry = new RevisionRegistry()
    const lake = { tableId, version: 3 }
    const inputs = [{ cellId: sales.id, revision: 1 }]
    const revision = registry.record(quality, { value: [{ total: 40 }], ms: 1 }, inputs, { lake })
    expect(revision).toMatchObject({ type: 'quality', engine: 'duckdb', lake, inputs })
    expect(writableTable(quality)).toBe(false)
  })

  it('conserve les deux versions lues pour une variation, même après éviction du résultat', () => {
    const registry = new RevisionRegistry(0)
    const source = JSON.stringify({
      ...defaultQuality,
      kind: 'variation',
      column: 'Prix',
      threshold: 10,
    })
    const variation = { ...quality, source }
    const record = (cell: Cell, previousVersion: number) =>
      registry.record(cell, { value: [{ status: 'ok' }], ms: 1 }, [], {
        lake: { tableId, version: 5, previousVersion },
      })
    for (const previous of [0, 1.5, 5, 6])
      expect(() => record(variation, previous)).toThrow(/précédente/)
    expect(() => record(quality, 4)).toThrow(/précédente/)
    record(variation, 3)
    expect(registry.history()[0]).toMatchObject({
      available: false,
      lake: { tableId, version: 5, previousVersion: 3 },
    })
  })

  it.each([
    { kind: 'expression' },
    { sql: 'SELECT 1' },
    { severity: 'ok' },
    { column: 8 },
    { column: 'a\0b' },
    { column: 'a'.repeat(513) },
    { kind: 'minimum', threshold: '5' },
    { kind: 'variation', threshold: -1 },
    { kind: 'allowed', values: [true] },
    { kind: 'allowed', values: ['a', 'a'] },
    { kind: 'allowed', values: ['b'.repeat(121)] },
    { kind: 'allowed', values: Array.from({ length: 101 }, (_, i) => String(i)) },
  ])('refuse une configuration invalide à l’import (%#)', (patch) => {
    const source = JSON.stringify({ ...defaultQuality, ...patch })
    expect(() =>
      openNotebook(JSON.stringify({ ...doc, cells: [sales, { ...quality, source }] })),
    ).toThrow()
  })

  it('autorise un brouillon sans exécuter de règle implicite', () => {
    const draft = parseQuality(JSON.stringify(defaultQuality))
    expect(() => qualitySql(draft, 'ventes')).toThrow(/colonne/)
    const column = 'Date'
    expect(() => qualitySql({ ...draft, column, kind: 'minimum' }, 'ventes')).toThrow(/seuil/)
    expect(() => qualitySql({ ...draft, column, kind: 'allowed' }, 'ventes')).toThrow(/valeurs/)
    expect(() => qualitySql({ ...draft, column }, 'ventes@v2')).toThrow(/tableau/)
    expect(() => anomaliesSql({ ...draft, column, kind: 'variation', threshold: 0 }, 'ventes')).toThrow(
      /totaux/,
    )
  })

  it('isole identifiants et littéraux dans un seul SELECT, y compris pour le détail', () => {
    const rule: QualityRule = {
      ...defaultQuality,
      column: 'Nom"; DELETE FROM ventes; --',
      kind: 'allowed',
      values: ["d'Ouest", "'); SELECT * FROM autre@v1; --", ''],
    }
    for (const sql of [qualitySql(rule, 'ventes'), anomaliesSql(rule, 'ventes')]) {
      const refs = sqlTables(sqlViewQuery(sql))
      expect(refs).toEqual([expect.objectContaining({ name: 'ventes' })])
      expect(sql).toContain('"Nom""; DELETE FROM ventes; --"')
      expect(sql).toContain("'d''Ouest'")
    }
    expect(anomaliesSql(rule, 'ventes')).toMatch(/LIMIT 20$/)
  })

  it('qualifie les colonnes pour éviter de contrôler toute la ligne en cas de champ absent', () => {
    const sql = qualitySql({ ...defaultQuality, column: 'ventes' }, 'ventes')
    expect(sql).toContain('t."ventes" IS NULL')
    expect(sql).toContain('FROM "ventes" AS t')
  })
})
