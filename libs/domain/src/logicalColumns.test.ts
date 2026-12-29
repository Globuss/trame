import { describe, expect, it } from 'vitest'
import { logicalColumns } from './index'

describe('Schéma logique des ressources', () => {
  it('expose les mêmes catégories avec DuckDB et Arrow sans perdre les types natifs', () => {
    const columns = (types: string[]) => types.map((type, i) => ({ name: 'c' + i, type }))
    const sql = logicalColumns({
      format: 'duckdb',
      columns: columns([
        'BIGINT',
        'UINTEGER',
        'DECIMAL(14,2)',
        'BOOLEAN',
        'DATE',
        'VARCHAR',
        'DOUBLE',
        'BLOB',
        'STRUCT',
        'ARRAY',
      ]),
    })
    const arrow = logicalColumns({
      format: 'arrow',
      columns: columns([
        'INT64',
        'UINT32',
        'DECIMAL(14,2)',
        'BOOL',
        'DATE',
        'UTF8',
        'FLOAT64',
        'BINARY',
        'STRUCT',
        'LIST',
      ]),
    })
    expect(sql.map((c) => c.kind)).toEqual([
      'integer',
      'integer',
      'decimal',
      'boolean',
      'date',
      'text',
      'number',
      'binary',
      'object',
      'list',
    ])
    expect(arrow.map((c) => c.kind)).toEqual(sql.map((c) => c.kind))
    expect(sql[2]).toEqual({
      name: 'c2',
      kind: 'decimal',
      nativeType: 'DECIMAL(14,2)',
      nullable: 'unknown',
    })
  })
  it('conserve uniquement la nullabilité déclarée, jamais une contrainte supposée', () => {
    const fields = logicalColumns({
      format: 'arrow',
      columns: [
        { name: 'a', type: 'INT64', nullable: false },
        { name: 'b', type: 'UTF8', nullable: true },
        { name: 'c', type: 'UNRECOGNIZED' },
      ],
    })
    expect(fields.map((c) => c.nullable)).toEqual([false, true, 'unknown'])
    expect(fields[2].kind).toBe('unknown')
    expect(logicalColumns({ format: 'json', columns: [{ name: 'a', type: 'MIXED' }] })[0]).toMatchObject(
      { kind: 'mixed', nullable: 'unknown' },
    )
  })
})
