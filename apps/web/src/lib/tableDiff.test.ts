import { describe, expect, it } from 'vitest'
import { compareTables } from './tableDiff'

describe('Comparaison par clé métier', () => {
  it('reconnaît une clé id et ignore l’ordre des lignes et des propriétés', () => {
    const diff = compareTables(
      [
        { code: 'A', id: 1, detail: { qte: 2, ttc: 7 } },
        { code: 'B', id: 2 },
      ],
      [
        { id: 2, code: 'B' },
        { id: 1, detail: { ttc: 7, qte: 2 }, code: 'A' },
      ],
    )!
    expect(diff.key).toBe('id')
    expect(diff.changes).toEqual({
      added: { count: 0, rows: [] },
      removed: { count: 0, rows: [] },
      modified: { count: 0, rows: [] },
    })
  })

  it('suggère une référence de commande et donne les champs avant et après', () => {
    const diff = compareTables(
      [
        { montant: 10, 'N° de commande': '001', note: null },
        { montant: 9, 'N° de commande': '002' },
      ],
      [
        { montant: 6, 'N° de commande': '003' },
        { montant: 20, 'N° de commande': '001', part: 0 },
      ],
    )!
    expect(diff.key).toBe('N° de commande')
    const { added, removed, modified } = diff.changes!
    expect(added.count).toBe(1)
    expect(added.rows[0].key).toBe('003')
    expect(removed.count).toBe(1)
    expect(removed.rows[0].key).toBe('002')
    expect(modified.count).toBe(1)
    expect(modified.rows[0]).toEqual({
      key: '001',
      omitted: 0,
      fields: [
        { name: 'montant', before: 10, after: 20 },
        { name: 'note', before: null, after: undefined },
        { name: 'part', before: undefined, after: 0 },
      ],
    })
  })

  it('signale les doublons, propose code et conserve le choix explicite invalide', () => {
    const before = [
      { id: 'a', code: 'E' },
      { id: 'b', code: 'F' },
    ]
    const after = [
      { id: 'a', code: 'E' },
      { id: 'a', code: 'F' },
    ]
    expect(compareTables(before, after)?.key).toBe('code')
    expect(compareTables(before, after)?.suggestion).toMatch(/id.*Doublon/)
    const invalid = compareTables(before, after, 'id')!
    expect(invalid.key).toBe('id')
    expect(invalid.issue).toMatch(/Doublon.*actuel/)
    expect(invalid.changes).toBeUndefined()
    expect(compareTables(after, before, 'id')?.issue).toMatch(/Doublon.*référence/)
    expect(compareTables(before, after, 'ancienne')?.issue).toMatch(/disparu/)
  })

  it('respecte une autre clé choisie et ne signale pas les doublons des colonnes ordinaires', () => {
    const before = [
      { id: 'a', code: 'E', montant: 1 },
      { id: 'b', code: 'F', montant: 1 },
    ]
    const after = [
      { id: 'c', code: 'E', montant: 1 },
      { id: 'b', code: 'F', montant: 1 },
    ]
    expect(compareTables(before, after)?.suggestion).toBeUndefined()
    expect(compareTables(before, after)?.changes!.added.count).toBe(1)
    const changes = compareTables(before, after, 'code')!.changes!
    expect(changes.added.count).toBe(0)
    expect(changes.removed.count).toBe(0)
    expect(changes.modified.rows[0].fields).toEqual([{ name: 'id', before: 'a', after: 'c' }])
  })

  it.each([null, ' ', {}, []])('bloque une clé absente ou invalide %j', (id) => {
    const diff = compareTables([{ id: 0 }], [{ id: 1 }, { id }])!
    expect(diff.issue).toBeTruthy()
    expect(diff.changes).toBeUndefined()
  })

  it('distingue les identifiants texte et numériques, y compris zéro', () => {
    const diff = compareTables([{ id: 0 }, { id: '001' }, { id: '1' }], [{ id: 1 }, { id: 0 }])!
    expect(diff.changes!.added.rows.map((r) => r.key)).toEqual([1])
    expect(diff.changes!.removed.rows.map((r) => r.key)).toEqual(['001', '1'])
  })

  it('compte toutes les différences mais limite le nombre de lignes et de champs affichés', () => {
    const before = Array.from({ length: 10 }, (_, id) => ({ id, a: 1, b: 2, c: 3, d: 4 }))
    const after = before.map((row) => (row.id % 2 ? row : { id: row.id }))
    const diff = compareTables(before, after)!
    expect(diff.changes!.modified.count).toBe(5)
    expect(diff.changes!.modified.rows).toHaveLength(3)
    expect(diff.changes!.modified.rows[0].fields).toHaveLength(3)
    expect(diff.changes!.modified.rows[0].omitted).toBe(1)
  })

  it('gère un résultat vide, les colonnes absentes et les scalaires sans déduire une position', () => {
    expect(compareTables([], [{ id: '1' }])?.changes!.added.count).toBe(1)
    expect(compareTables([{ id: '1' }], [])?.changes!.removed.count).toBe(1)
    expect(compareTables([], [])?.changes!.modified.count).toBe(0)
    expect(compareTables([{ a: 1 }], [{ b: 1 }])?.issue).toMatch(/commune/)
    expect(compareTables([{ a: 1 }], [{ a: 1 }, {}])?.issue).toMatch(/absente/)
    expect(compareTables(1, 2)).toBeNull()
    expect(compareTables([1], [1, 2])).toBeNull()
  })
})
