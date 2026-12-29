import { sqlMutation, sqlTables } from '@trame/domain'
import { describe, expect, it } from 'vitest'
import { formatSql } from './sql'

describe('Mise en forme SQL', () => {
  it('indente la requête et conserve les identifiants, les alias et les chaînes', () => {
    const source = `SELECT "Nature culture" AS Nature,COUNT(*) AS nb FROM "table_csv" AS t WHERE t.nom='l''été  2026' GROUP BY "Nature culture";`
    const formatted = formatSql(source)
    expect(formatted).toContain('\n  "Nature culture" AS Nature')
    expect(formatted).toContain('"table_csv" AS t')
    expect(formatted).toContain("'l''été  2026'")
    expect(formatSql(formatted)).toBe(formatted)
  })

  it('conserve les deux syntaxes de version, y compris les commentaires et les alias', () => {
    const source = `-- FROM ventes@v4
      SELECT a.id, 'FROM ventes@v3' AS note FROM ventes@v1 a JOIN "Ventes" Version /* archive */ AS OF 2 AS b ON a.id=b.id`
    const formatted = formatSql(source)
    expect(formatted).toContain('-- FROM ventes@v4')
    expect(formatted).toContain("'FROM ventes@v3'")
    expect(formatted).toContain('ventes@v1 a')
    expect(formatted).toContain('"Ventes" Version /* archive */ AS OF 2 AS b')
    expect(sqlTables(formatted)).toMatchObject([
      { name: 'ventes', revision: 1 },
      { name: 'ventes', revision: 2 },
    ])
    expect(formatSql(formatted)).toBe(formatted)
  })

  it('distingue la cible courante de la source historique', () => {
    const formatted = formatSql('INSERT INTO ventes SELECT * FROM "ventes"@V12')
    expect(sqlMutation(formatted)).toEqual({ name: 'ventes', operation: 'INSERT' })
    expect(formatted).toContain('"ventes"@V12')
  })

  it('préserve les paramètres SQLite et les noms entre crochets', () => {
    const formatted = formatSql('SELECT [nom], ?1, $p, :client FROM [ventes]@v2 WHERE id=@v3', 'sqlite')
    for (const token of ['[nom]', '?1', '$p', ':client', '[ventes]@v2', '@v3'])
      expect(formatted).toContain(token)
  })

  it('préserve les paramètres, les opérateurs et les chaînes délimitées de DuckDB', () => {
    const formatted = formatSql('SELECT montant::BIGINT//2, $note$FROM  t@v4$note$ FROM t WHERE id=$id')
    expect(formatted).toContain('montant::BIGINT // 2')
    expect(formatted).toContain('$note$FROM  t@v4$note$')
    expect(formatted).toContain('id = $id')
  })

  it('refuse de supprimer un saut de ligne qui concatène deux chaînes DuckDB', () => {
    expect(() => formatSql("SELECT 'un'\n 'deux'")).toThrow(/DuckDB/)
  })

  it('ne reprend pas le contenu de la requête dans une erreur', () => {
    expect(() => formatSql("SELECT 'confidentiel")).toThrow(
      /^Impossible de formater la requête\. Vérifiez la syntaxe SQL\.$/,
    )
  })

  it.each(['SELECT * FROM ventes@v', 'SELECT * FROM ventes VERSION AS OF', 'SELECT (1'])(
    'refuse de reformater une expression incomplète (%s)',
    (source) => expect(() => formatSql(source)).toThrow(),
  )
})
