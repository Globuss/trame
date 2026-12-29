import { describe, expect, it } from 'vitest'
import {
  isTableSchema,
  isTableTransfer,
  makeTableSchema,
  matchesTableSchema,
  MAX_RELATION_BYTES,
  MAX_SCHEMA_COLUMNS,
} from './tables'

const column = { name: 'montant', type: 'DECIMAL(14,2)' }
const schema = makeTableSchema('duckdb', [column])

describe('Schéma public de table', () => {
  it('valide les noms exacts indépendamment de l’ordre des clés JSON et du contenu', () => {
    const fields = makeTableSchema('arrow', [column, { name: '1', type: 'DATE' }])
    expect(matchesTableSchema(fields, [])).toBe(true)
    expect(matchesTableSchema(fields, [{ montant: null, 1: '2026-01-01' }])).toBe(true)
    expect(matchesTableSchema(schema, [{ montant: 1 }, { autre: 1 }])).toBe(false)
    expect(matchesTableSchema(schema, [{ montant: 1, autre: 1 }])).toBe(false)
    expect(matchesTableSchema({ ...schema, truncated: true }, [{ montant: 1, autre: 1 }])).toBe(true)
    expect(matchesTableSchema({ ...schema, truncated: true }, [{ autre: 1 }])).toBe(false)
  })

  it('borne la largeur et la taille après échappement JSON', () => {
    const wide = Array.from({ length: MAX_SCHEMA_COLUMNS + 1 }, (_, i) => ({
      ...column,
      name: String(i),
    }))
    const result = makeTableSchema('arrow', wide)
    expect(result.truncated).toBe(true)
    expect(result.columns).toHaveLength(MAX_SCHEMA_COLUMNS)
    expect(isTableSchema(result)).toBe(true)
    expect(isTableSchema({ ...schema, columns: wide })).toBe(false)
    const escaped = wide.slice(0, 100).map(({ name, type }) => ({ name: name + '"'.repeat(250), type }))
    const summary = makeTableSchema('json', escaped)
    expect(summary.truncated).toBe(true)
    expect(isTableSchema(summary)).toBe(true)
    expect(isTableSchema({ ...schema, columns: escaped })).toBe(false)
  })

  it('ne transmet aucune colonne ambiguë ou invalide', () => {
    for (const bad of [
      { name: '', type: 'STRING' },
      { name: 'ê'.repeat(129), type: 'STRING' },
      { name: 'a\nb', type: 'STRING' },
      { ...column, type: "ENUM('x')" },
      { ...column, values: ['x'] },
    ]) {
      expect(isTableSchema({ ...schema, columns: [bad] })).toBe(false)
    }
    expect(isTableSchema({ ...schema, query: 'SQL' })).toBe(false)
    expect(isTableSchema({ ...schema, columns: [column, column] })).toBe(false)
    expect(isTableSchema({ ...schema, columns: [] })).toBe(false)
    expect(isTableSchema(makeTableSchema('json', [{ name: '', type: 'STRING' }]))).toBe(true)
  })

  it('exige un reçu DuckDB avec taille et nombre de lignes entiers', () => {
    const valid = { name: 'ventes', schema, rows: 0, bytes: MAX_RELATION_BYTES }
    expect(isTableTransfer(valid)).toBe(true)
    for (const change of [
      { name: '../ventes' },
      { path: 'source' },
      { schema: { ...schema, format: 'json' } },
      { bytes: 0 },
      { bytes: MAX_RELATION_BYTES + 1 },
      { rows: -1 },
      { rows: 0.1 },
      { rows: Number.MAX_SAFE_INTEGER + 1 },
    ])
      expect(isTableTransfer({ ...valid, ...change })).toBe(false)
  })
})
