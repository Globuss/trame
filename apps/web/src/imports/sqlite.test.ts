import { createRequire } from 'node:module'
import initSqlJs from 'sql.js'
import { describe, expect, it, vi } from 'vitest'
import { runSql } from '../../../../libs/kernels/src/sql'
import { maxUploadBytes } from '@/lib/tableBounds'
import { LocalReader } from './reader'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')
const SQL = await initSqlJs({ locateFile: () => wasm })

function database(sql: string, name = 'magasin.sqlite', wal = false) {
  const db = new SQL.Database()
  try {
    db.run(sql)
    const bytes = new Uint8Array(db.export())
    if (wal) bytes[18] = bytes[19] = 2
    return new File([bytes], name)
  } finally {
    db.close()
  }
}

describe('Import SQLite local', () => {
  it('propose les tables et importe uniquement la sélection avec les types nécessaires à une jointure', async () => {
    const file = database(`
      CREATE TABLE articles(id INTEGER PRIMARY KEY AUTOINCREMENT, nom TEXT);
      INSERT INTO articles(nom) VALUES ('Café'), ('Thé');
      CREATE TABLE ventes(id, prix);
      INSERT INTO ventes VALUES (1, 2.5), (1, 3), (2, 4), (2, 5), (1, 6), (2, 7);
      CREATE TABLE photos(photo);
      INSERT INTO photos VALUES (X'0102');
    `)
    const reader = new LocalReader()
    await expect(reader.open(file, true)).resolves.toEqual({
      kind: 'collection',
      format: 'sqlite',
      skipped: [],
      sheets: [{ name: 'articles' }, { name: 'photos' }, { name: 'ventes' }],
    })
    const preview = await reader.preview({ index: 2 })
    expect(preview).toMatchObject({ columns: ['id', 'prix'], count: 6, warnings: [] })
    expect(preview.rows).toHaveLength(5)
    await expect(reader.preview({ index: 1 })).rejects.toThrow(/photos.*BLOB/)
    const tables = await reader.collect([{ index: 2 }, { index: 0 }])
    expect(tables.map((t) => t.name)).toEqual(['ventes', 'articles'])
    const inputs = Object.fromEntries(tables.map((t) => [t.name, JSON.parse(t.source)]))
    const { value } = await runSql(
      'SELECT nom, sum(prix) AS total FROM ventes JOIN articles USING (id) GROUP BY nom ORDER BY nom',
      inputs,
      wasm,
    )
    expect(value).toEqual([
      { nom: 'Café', total: 11.5 },
      { nom: 'Thé', total: 16 },
    ])
  })

  it('conserve les grands entiers et les lignes entièrement nulles même lors du remplacement', async () => {
    const reader = new LocalReader()
    const file = database(
      `
      CREATE TABLE "la ""table""; test"(ref, texte);
      INSERT INTO "la ""table""; test" VALUES (9223372036854775807, 'été'), (4, '002'), (NULL,NULL);
    `,
      'archive.DB',
      true,
    )
    await expect(reader.open(file, false)).resolves.toMatchObject({
      kind: 'collection',
      sheets: [{ name: 'la "table"; test' }],
    })
    const { warnings } = await reader.preview({ index: 0 })
    expect(warnings.join()).toContain('WAL')
    const [table] = await reader.collect([{ index: 0 }])
    expect(JSON.parse(table.source)).toEqual([
      { ref: '9223372036854775807', texte: 'été' },
      { ref: '4', texte: '002' },
      { ref: null, texte: null },
    ])
    await expect(reader.collect([{ index: 0 }, { index: 0 }])).rejects.toThrow(/doublon/)
    await expect(reader.open(new File(['erreur'], 'faux.sqlite'), true)).rejects.toThrow(/SQLite/)
    await expect(reader.collect([{ index: 0 }])).rejects.toThrow(/introuvable/)
  })

  it('écarte les vues, tables virtuelles, auxiliaires, calculées, vides ou incompatibles', async () => {
    const reader = new LocalReader()
    const file = database(
      `
      CREATE TABLE villes(nom);
      INSERT INTO villes VALUES ('Rouen');
      CREATE VIEW vue AS SELECT * FROM indisponible;
      CREATE VIRTUAL TABLE recherche USING fts3(nom);
      CREATE TABLE calcul(x, y GENERATED ALWAYS AS (x * 2));
      INSERT INTO calcul VALUES (7);
      CREATE TABLE vide(nom);
      CREATE TABLE reserve("__proto__");
    `,
      'villes.sqlite3',
    )
    const result = await reader.open(file, true)
    if (result.kind !== 'collection') throw new Error('Choix des tables attendu')
    expect(result.sheets).toEqual([{ name: 'villes' }])
    expect(result.skipped).toHaveLength(5)
    expect(result.skipped.join()).toMatch(/calculées/)
    expect(result.skipped.join()).toMatch(/virtuelle/)
    expect((await reader.preview({ index: 0 })).rows).toEqual([['Rouen']])
  })

  it('refuse les autres formats, les bases endommagées et les gros fichiers avant lecture', async () => {
    const reader = new LocalReader()
    const oversized = new File([], 'grand.sqlite')
    Object.defineProperty(oversized, 'size', { value: maxUploadBytes + 1 })
    const read = vi.spyOn(oversized, 'arrayBuffer')
    await expect(reader.open(oversized, true)).rejects.toThrow(/5 Mio/)
    expect(read).not.toHaveBeenCalled()
    for (const data of ['pas une base', 'SQLite format 3\0' + 'x'.repeat(1024)])
      await expect(reader.open(new File([data], 'test.db'), true)).rejects.toThrow(/SQLite illisible/)
  })

  it('contrôle le nombre de lignes puis la taille convertie sans tronquer la sélection', async () => {
    const reader = new LocalReader()
    const file = database(`
      CREATE TABLE mesures(n);
      WITH RECURSIVE serie(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM serie WHERE n<20001)
      INSERT INTO mesures SELECT n FROM serie;
    `)
    await expect(reader.open(file, true)).rejects.toThrow(/20 000/)
    const expanded = database(`
      CREATE TABLE import(n);
      WITH RECURSIVE serie(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM serie WHERE n<20000)
      INSERT INTO import SELECT n FROM serie;
      ALTER TABLE import ADD COLUMN description TEXT DEFAULT '${'a'.repeat(120)}';
    `)
    await reader.open(expanded, true)
    expect((await reader.preview({ index: 0 })).count).toBe(20000)
    await expect(reader.collect([{ index: 0 }])).rejects.toThrow(/2 Mio/)
  })
})
