import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { runSql } from '../../../../libs/kernels/src/sql'
import { columnsOf, makeQuery, schemaChanges, type Query } from './sql-query'
import { readTables } from './tabular'
import { Session } from './session'
import { blank, freshName, makeCell } from './templates'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')
const rows = [
  { ville: 'Lille', 'Prix "TTC"': 14.5, code: '0002' },
  { ville: 'Lille', 'Prix "TTC"': 16, code: '0003' },
  { ville: 'Paris', 'Prix "TTC"': 60, code: '0012' },
  { ville: 'Paris', 'Prix "TTC"': null, code: '0013' },
]
const columns = columnsOf(rows)
const run = async (q: Query) =>
  (await runSql(makeQuery('ventes', columns, q), { ventes: rows }, wasm)).value

describe('Construire une cellule SQL depuis un tableau', () => {
  it('place la version avant l’alias pour les deux moteurs et valide son numéro', () => {
    for (const engine of ['duckdb', 'sqlite'] as const) {
      expect(makeQuery('ventes', columns, { calculation: 'count', engine, revision: 3 })).toBe(
        'SELECT COUNT(*) AS "nombre"\nFROM "ventes" VERSION AS OF 3 AS t;',
      )
    }
    for (const revision of [0, -2, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])
      expect(() => makeQuery('ventes', columns, { calculation: 'count', revision })).toThrow(/version/)
  })

  it('signale la perte de champs ou de types avant remplacement et tolère les ajouts', () => {
    const before = [{ ville: 'Lille', montant: 50, code: '0012' }]
    expect(schemaChanges(before, [{ code: '0001', ville: 'Metz', montant: 55, extra: true }])).toEqual(
      [],
    )
    expect(schemaChanges(before, [{ ville: 'Metz', montant: '55 €' }])).toEqual([
      '« montant » de Nombre à Texte',
      '« code » supprimée',
    ])
  })
  it('distingue nombre, texte, vide et valeurs mélangées, même sur des lignes incomplètes', () => {
    expect(
      columnsOf([
        { a: null, b: 0, c: null, d: true },
        { a: 1, b: '2', e: ['a'] },
      ]),
    ).toEqual([
      { name: 'a', kind: 'Nombre' },
      { name: 'b', kind: 'Mixte' },
      { name: 'c', kind: 'Vide' },
      { name: 'd', kind: 'Booléen' },
      { name: 'e', kind: 'JSON' },
    ])
    expect(freshName(blank(), 'SQLite_schema')).toBe('table_sqlite_schema')
    expect(() => makeQuery('x', columnsOf([{ a: 1, A: 2 }]), { calculation: 'rows' })).toThrow(/unique/)
  })

  it('génère un aperçu limité et calcule les groupes et moyennes sur la table complète', async () => {
    const many = Array.from({ length: 124 }, (_, i) => ({ a: i }))
    const fields = columnsOf(many)
    const groups = { calculation: 'count', group: 'a' } as const
    const grouped = makeQuery('t', fields, { ...groups, engine: 'duckdb' })
    expect(grouped).not.toContain('LIMIT')
    expect(makeQuery('t', fields, { ...groups, engine: 'sqlite' })).toContain('LIMIT 100')
    expect(makeQuery('t', fields, { calculation: 'rows', engine: 'duckdb' })).not.toContain('LIMIT')
    expect(
      (await runSql(makeQuery('t', fields, { calculation: 'rows' }), { t: many }, wasm)).value,
    ).toHaveLength(100)
    expect(
      (await runSql(makeQuery('t', fields, { calculation: 'count' }), { t: many }, wasm)).value,
    ).toEqual([{ nombre: 124 }])
    expect(await run({ calculation: 'sum', measure: 'Prix "TTC"', group: 'ville' })).toEqual([
      { ville: 'Paris', somme: 60 },
      { ville: 'Lille', somme: 30.5 },
    ])
    expect(
      await run({
        calculation: 'avg',
        measure: 'Prix "TTC"',
        filter: { column: 'ville', comparison: '=', value: 'Lille' },
      }),
    ).toEqual([{ moyenne: 15.25 }])
    expect(
      await run({
        calculation: 'min',
        measure: 'Prix "TTC"',
        filter: { column: 'Prix "TTC"', comparison: '>', value: '14,5' },
      }),
    ).toEqual([{ minimum: 16 }])
    expect(await run({ calculation: 'max', measure: 'Prix "TTC"' })).toEqual([{ maximum: 60 }])
  })

  it('conserve les titres et les textes de filtre littéraux', async () => {
    const header = 'Prix " TTC; SELECT 1; --'
    const text = "L'Oréal' OR 1 = 1 --"
    const data = [
      { [header]: 2, somme: text },
      { [header]: 1, somme: 'autre' },
    ]
    const query = makeQuery('data', columnsOf(data), {
      calculation: 'sum',
      measure: header,
      group: 'somme',
      filter: { column: 'somme', comparison: '=', value: text },
    })
    expect((await runSql(query, { data }, wasm)).value).toEqual([{ somme: text, somme_total: 2 }])
    expect(() =>
      makeQuery('data', columns, {
        calculation: 'count',
        filter: { column: 'ville', comparison: 'in', value: text },
      }),
    ).toThrow(/invalide/)
    expect(() => makeQuery('data', columns, { calculation: 'sum', measure: 'ville' })).toThrow(
      /numérique/,
    )
  })

  it('suit les deux versions de la source et échoue si la colonne disparaît au remplacement', async () => {
    const [table] = await readTables(new File(['ville;montant\nLille;14,5\nLille;16'], 'ventes.csv'))
    const sales = makeCell('data', 'ventes', JSON.stringify(table.rows))
    const query = makeCell(
      'sql',
      'bilan',
      makeQuery(sales.name, columnsOf(table.rows), {
        calculation: 'sum',
        measure: 'montant',
        group: 'ville',
      }),
      [sales.id],
    )
    const session = new Session(blank('Ventes', [sales, query]), false, {
      dispose() {},
      run: (_lang, source, inputs) => runSql(source, inputs, wasm),
    })
    const replace = (value: unknown) =>
      session.dispatch({ type: 'update', id: sales.id, patch: { source: JSON.stringify(value) } })
    await session.run(query.id)
    replace([{ ville: 'Lille', montant: 40.5 }])
    expect(session.snapshot().results[query.id].stale).toBe(true)
    await session.run(query.id)
    expect(
      session.registry.history(query.id).map((r) => [r.revision, r.inputs[0].revision, r.value]),
    ).toEqual([
      [2, 2, [{ ville: 'Lille', somme: 40.5 }]],
      [1, 1, [{ ville: 'Lille', somme: 30.5 }]],
    ])
    replace([{ ville: 'Paris', total: 999 }])
    await expect(session.run(query.id)).rejects.toThrow(/bilan/)
    expect(session.snapshot().results[query.id].error).toMatch(/montant/)
    expect(session.registry.latest(query.id)?.revision).toBe(2)
    expect(session.registry.latest(sales.id)?.revision).toBe(3)
    session.clear()
    expect(session.registry.history()).toEqual([])
  })
})
