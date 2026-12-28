import { describe, expect, it } from 'vitest'
import { sqlMutation, sqlMutationTarget, sqlTables } from './sqlTables'

describe('Écritures SQL sur une table du carnet', () => {
  it.each([
    ['UPDATE "Ventes" SET n = 0; SELECT * FROM ventes@v1', '"Ventes"', undefined],
    ['INSERT INTO ventes SELECT * FROM ventes@v4', 'ventes', undefined],
    ['-- 📈\nDELETE FROM ventes@v2 WHERE id = 1', 'ventes@v2', 2],
    ['DELETE FROM ventes VERSION AS OF', 'ventes VERSION AS OF', 0],
  ])('repère la cible sans valider le reste de la requête (%s)', (sql, ref, revision) => {
    const table = sqlMutationTarget(sql)
    expect(table?.name).toBe('ventes')
    expect(table?.revision).toBe(revision)
    expect(sql.slice(table?.from, table?.to)).toBe(ref)
  })

  it('identifie la cible du calcul sans confondre les commentaires et les chaînes avec des instructions', () => {
    const sql = `-- INSERT INTO autre
      /* DELETE /* ; */ FROM ventes */
      Update "Requete_Table_CSV" SET Nature = 'l''été; FROM t@v4'
      WHERE Nature = 'L'; -- SELECT 1`
    expect(sqlMutation(sql)).toEqual({ operation: 'UPDATE', name: 'requete_table_csv' })
  })

  it.each([
    ['DELETE', 'delete /* remarque */ FROM [Ventes] where id in (select id from ventes@v4)'],
    ['INSERT', 'INSERT INTO \`ventes\`(id, note) VALUES (1, $$;$$);'],
    ['INSERT', 'INSERT OR REPLACE INTO ventes SELECT * FROM archives VERSION AS OF 2'],
    ['INSERT', 'insert or ignore into VENTES values (1, $txt$x; y$txt$)'],
    ['UPDATE', "; UPDATE ventes SET note = E'a\\' ; b'; /* suite */"],
    ['UPDATE', 'UPDATE ventes AS a SET id = b.id FROM ventes@v2 b'],
    ['UPDATE', 'UPDATE OR IGNORE ventes SET n = 0'],
  ])('reconnaît %s (%s)', (operation, sql) => {
    expect(sqlMutation(sql)).toEqual({ operation, name: 'ventes' })
  })

  it.each([
    'UPDATE ventes@v4 SET n = 0',
    'DELETE FROM "ventes" VERSION /* commentaire */ AS OF 3',
    'INSERT INTO ventes@V2(id) VALUES (1)',
    'UPDATE ventes /* commentaire */ @v SET id = 1',
  ])('refuse une écriture dans une version historique (%s)', (sql) => {
    expect(() => sqlMutation(sql)).toThrow(/lecture seule/)
  })

  it.each([
    'UPDATE ventes SET n = 0; SELECT * FROM ventes',
    'DELETE FROM ventes; -- ...\n DELETE FROM stock',
    "INSERT INTO ventes VALUES (';'); /* ... */ ; SELECT 1",
  ])('refuse une deuxième instruction après une écriture (%s)', (sql) => {
    expect(() => sqlMutation(sql)).toThrow(/cellule distincte/)
  })

  it.each([
    '',
    '/* UPDATE ventes SET x = 1 */',
    'SELECT * FROM ventes@v1',
    'WITH t AS (SELECT 1) SELECT * FROM t',
    'CREATE TEMP TABLE tmp AS SELECT * FROM ventes; UPDATE tmp SET n = 0; SELECT * FROM tmp',
    'BEGIN; INSERT INTO tmp VALUES (1); COMMIT',
    'UPDATE main.ventes SET n = 0',
    'DELETE FROM',
    'INSERT INTO',
  ])('laisse les autres requêtes au moteur SQL (%s)', (sql) => {
    expect(sqlMutationTarget(sql)).toBeUndefined()
    expect(sqlMutation(sql)).toBeUndefined()
  })
})

function references(source: string) {
  return sqlTables(source).map(({ name, revision, from, to }) => [
    name,
    revision,
    source.slice(from, to),
  ])
}

describe('Références aux versions dans le SQL', () => {
  it('isole la table et sa version, sans consommer les alias, avec des positions utilisables dans le texte original', () => {
    const sql = `SELECT '📈', a.mois
       FROM Ventes AS a
       LEFT JOIN "Ventes" Version AS oF 2 AS b ON a.mois = b.mois
       JOIN ventes@v1 c ON c.mois = b.mois`
    expect(references(sql)).toEqual([
      ['ventes', undefined, 'Ventes'],
      ['ventes', 2, '"Ventes" Version AS oF 2'],
      ['ventes', 1, 'ventes@v1'],
    ])
  })

  it('gère les sous-requêtes, listes de tables et instructions successives', () => {
    const sql =
      'SELECT * FROM (SELECT a, b FROM [source]@V3) s, `autre` WHERE x IN (1, 2); FROM "t"@v4 SELECT a, b'
    expect(references(sql)).toEqual([
      ['source', 3, '[source]@V3'],
      ['autre', undefined, '`autre`'],
      ['t', 4, '"t"@v4'],
    ])
  })

  it('ignore les commentaires, chaînes, paramètres, colonnes et identifiants cités', () => {
    const sql = `SELECT 'l''été FROM a@v1', "JOIN b@v2", $$ FROM c@v3 $$, $mot$ JOIN d $mot$,
           E'it\\'s FROM e', @from, :join, extract(year FROM date_vente), trim('x' FROM titre)
      FROM /* FROM f /* JOIN g */ */ ventes VERSION -- JOIN h
          AS /* I */ OF 2 AS t
     WHERE t.id IS DISTINCT FROM client AND t.v = @v1 -- FROM j@v5`
    expect(references(sql)).toEqual([
      ['ventes', 2, 'ventes VERSION -- JOIN h\n          AS /* I */ OF 2'],
    ])
  })

  it('préserve un alias version et les paramètres SQLite', () => {
    expect(references('SELECT version.x FROM t version WHERE version.x = @v3')).toEqual([
      ['t', undefined, 't'],
    ])
    expect(references('SELECT * FROM t AS version, t2 AS t WHERE t.x = @version')).toEqual([
      ['t', undefined, 't'],
      ['t2', undefined, 't2'],
    ])
  })

  it('ne traite pas les schémas ou fonctions de table comme des entrées simples', () => {
    expect(references("FROM main.t, read_parquet('x'), fn(a, b) JOIN s@v2 USING (id)")).toEqual([
      ['s', 2, 's@v2'],
    ])
  })

  it.each([
    ' VERSION AS OF 0',
    ' VERSION AS OF -1',
    ' VERSION AS OF 2.4',
    ' VERSION AS OF 2 + 3',
    ' VERSION AS OF 2e2',
    ' VERSION AS OF',
    ' VERSION AS OF NULL',
    ' VERSION AS OF @param',
    ' VERSION AS OF 9007199254740992',
    '@v0',
    '@v',
    '@v1.5',
    '@v2x',
    '@v' + '1'.repeat(80),
    '@v9007199254740992',
  ])('signale une version invalide ou incomplète (%s) sans la confondre avec la dernière', (suffix) => {
    expect(sqlTables('SELECT * FROM ventes' + suffix)).toMatchObject([{ name: 'ventes', revision: 0 }])
  })

  it.each(['SELECT * FROM', 'FROM "t', "SELECT 'x FROM t", '/* FROM t', 'SELECT $tag$ FROM t'])(
    'tolère la saisie incomplète (%s)',
    (source) => expect(sqlTables(source)).toEqual([]),
  )

  it('borne les listes extrêmes et signale le dépassement avant toute exécution', () => {
    const tables = sqlTables('FROM ' + 't,'.repeat(100_000) + 'ventes@v2')
    expect(tables).toHaveLength(4097)
    expect(tables.at(-1)?.revision).toBe(0)
  })
})
