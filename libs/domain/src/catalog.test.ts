import { describe, expect, it } from 'vitest'
import { RevisionRegistry, type Cell } from './index'
import type { TableSchema } from '../../execution-contract/src/tables'

const source: Cell = { id: 'a', name: 'ventes', type: 'data', source: '', dependsOn: [] }
const view: Cell = { ...source, type: 'sql', engine: 'duckdb', view: true }
const consumer: Cell = { ...source, id: 'b', name: 'bilan', type: 'python', dependsOn: ['a'] }
const schema: TableSchema = { format: 'duckdb', columns: [{ name: 'nature', type: 'ENUM' }] }
const result = (value: unknown) => ({ value, ms: 1 })

describe('Catalogue des résultats', () => {
  it('ne confond pas les collections avec des tables', () => {
    const registry = new RevisionRegistry()
    const describe = (value: unknown) => registry.record(consumer, result(value), []).resource
    expect(describe(0)).toEqual({ kind: 'scalar', type: 'number' })
    expect(describe(false)).toEqual({ kind: 'scalar', type: 'boolean' })
    expect(describe(null)).toEqual({ kind: 'scalar', type: 'null' })
    expect(describe({ nature: 'S' })).toEqual({ kind: 'object' })
    expect(describe([1, 2])).toEqual({ kind: 'array', length: 2 })
    expect(describe([])).toEqual({ kind: 'array', length: 0 })
  })

  it('borne les observations JSON, et distingue absence, valeurs nulles et types mixtes', () => {
    const rows = [
      { n: null, x: 1, objet: { prive: 42 }, liste: [], absent: null },
      { n: 12, x: true },
      ...Array(48).fill({ n: 1 }),
      { n: 'hors échantillon', autre: 0 },
    ]
    const rev = new RevisionRegistry().record(source, result(rows), [])
    expect(rev.resource).toEqual({
      kind: 'table',
      storage: 'inline',
      rows: 51,
      observedRows: 50,
      schema: {
        format: 'json',
        columns: [
          { name: 'n', type: 'NUMBER' },
          { name: 'x', type: 'MIXED' },
          { name: 'objet', type: 'OBJECT' },
          { name: 'liste', type: 'ARRAY' },
          { name: 'absent', type: 'UNKNOWN' },
        ],
      },
    })
  })

  it('ne propage pas la taille de la source DuckLake à une projection', () => {
    const tableId = 'a'.repeat(64)
    const options = { lake: { tableId, version: 2, total: 1000 } }
    const registry = new RevisionRegistry()
    const input = registry.record(
      { ...source, lakeId: tableId, delimited: 'csv' },
      result([{ n: 1 }]),
      [],
      options,
    )
    expect(input.resource).toMatchObject({ storage: 'ducklake', previewRows: 1, rows: 1000 })
    const projection = registry.record(
      { ...view, id: 'sql', view: undefined },
      result([{ somme: 1 }]),
      [],
      options,
    )
    expect(projection.resource).toMatchObject({ storage: 'inline', rows: 1 })
    expect(registry.record(view, result([{ n: 1 }]), [], options).resource).not.toHaveProperty('rows')
  })

  it('garde le schéma par révision, même quand les octets ont expiré', () => {
    const registry = new RevisionRegistry(0)
    const first = registry.record(view, { ...result([]), schema }, [])
    expect(first.available).toBe(false)
    expect(first.resource).toEqual({ kind: 'table', storage: 'view', previewRows: 0, schema })
    if (first.resource.kind === 'table') first.resource.schema!.columns[0].name = 'modification'
    registry.record(view, result([{ montant: 42 }]), [])
    expect(registry.get('a', 1)?.resource).toMatchObject({ schema })
    expect(JSON.stringify(registry.history())).not.toMatch(/nature|montant|modification/)
  })

  it('ne convertit jamais un libellé de catalogue libre ou incomplet en SQL', () => {
    const registry = new RevisionRegistry()
    const table = { ...view, view: undefined }
    const record = (type: string, truncated?: true) =>
      registry.record(
        table,
        {
          ...result([]),
          schema: {
            format: 'duckdb',
            columns: [{ name: 'montant', type }],
            ...(truncated && { truncated }),
          },
        },
        [],
      )
    for (const type of [
      'DATE) AS SELECT (1',
      'VARCHAR, AUTRE INT',
      'DECIMAL(45,0)',
      'DECIMAL(3,4)',
      'STRUCT',
      'ENUM',
    ])
      expect(record(type).emptySchema).toBeUndefined()
    expect(record('INTEGER', true).emptySchema).toBeUndefined()
    const exact = record('DECIMAL(14,2)')
    expect(exact.emptySchema).toEqual([{ name: 'montant', type: 'DECIMAL(14,2)' }])
    expect(JSON.stringify(exact)).not.toContain('montant')
  })

  it('distingue une révision de la vue du numéro DuckLake et refuse tout décalage', () => {
    const lake = { tableId: 'b'.repeat(64), version: 7 }
    const registry = new RevisionRegistry()
    registry.record(view, result([{ nature: 'S' }]), [], { lake })
    const ref = [{ cellId: view.id, revision: 1 }]
    const receipt = { name: view.name, bytes: 128, rows: 700, schema }
    for (const invalid of [{ ...lake, version: 6 }, { ...lake, tableId: 'c'.repeat(64) }, undefined]) {
      const output = { ...result(700), transfer: { ...receipt, ...(invalid && { lake: invalid }) } }
      expect(() => registry.record(consumer, output, ref)).toThrow('vue transmise')
    }
    const rev = registry.record(consumer, { ...result(700), transfer: { ...receipt, lake } }, ref)
    expect(rev.lake).toEqual(lake)
    expect(rev.transfer).toMatchObject({ lake, revision: 1, rows: 700 })
    expect(rev.resource).toEqual({ kind: 'scalar', type: 'number' })
  })

  it('lie le reçu à la vue exacte et sépare le type écrit en Parquet du type de sortie SQL', () => {
    const registry = new RevisionRegistry()
    registry.record(view, { ...result([{ nature: 'S' }]), schema }, [])
    registry.record({ ...view, name: 'autre' }, result([{ n: 0 }]), [])
    const transfer = {
      name: 'ventes',
      bytes: 1000,
      rows: 2000,
      schema: { ...schema, columns: [{ name: 'nature', type: 'VARCHAR' }] },
    }
    const output = { ...result(1), transfer }
    const ref = { cellId: 'a', revision: 1 }
    expect(() => registry.record(consumer, output, [{ ...ref, revision: 2 }])).toThrow('vue transmise')
    expect(() => registry.record(source, output, [ref])).toThrow('Reçu')
    expect(() =>
      registry.record(consumer, { ...output, transfer: { ...transfer, rows: -1 } }, [ref]),
    ).toThrow('Reçu')
    const rev = registry.record(consumer, output, [ref])
    expect(rev.revision).toBe(1)
    expect(rev.transfer).toEqual({ ...ref, ...transfer })
    expect(registry.get('a', 1)?.resource).toMatchObject({ schema })
    expect(JSON.stringify(rev)).not.toContain('nature')
  })

  it('conserve les colonnes sur la table vidée, sans les attribuer au reçu de modification', () => {
    const registry = new RevisionRegistry()
    registry.record(source, result([{ nature: 'S' }]), [])
    const { target, writer } = registry.recordMutation(
      source,
      { ...consumer, type: 'sql', engine: 'duckdb' },
      { ...result([]), schema },
      [{ cellId: 'a', revision: 1 }],
      'DELETE',
    )
    expect(target.resource).toEqual({ kind: 'table', storage: 'inline', rows: 0, schema })
    expect(writer.resource).toEqual({ kind: 'write' })
  })
})
