import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyCsv(run, profile) {
  const count = 300_000
  const sources = [
    ['ventes', 'csv', 'produit;quantite;code\n' + '"Café du jour";2;1\n'.repeat(count)],
    ['tarifs', 'csv', 'produit,prix\n"Café du jour",21\n'],
    ['zones', 'tsv', 'code\tville\n1\tNîmes\n'],
  ]
  const files = sources.map(([name, format, text]) => ({ name, format, size: Buffer.byteLength(text) }))
  const payload = Buffer.from(sources.map(([, , text]) => text).join(''))
  const id = randomUUID()
  const options = {
    profile,
    files,
    payload,
    group: profile.reuseParquet ? { id, action: 'store' } : undefined,
  }
  const projection = 'SELECT produit, quantite, code FROM ventes'
  const preview = await run('duckdb', projection, {}, { ...options, allowPreview: true, details: true })
  assert.equal(preview.truncated, true)
  assert.equal(preview.value.length, 50)
  const read = profile.reuseParquet ? { profile, files, group: { id, action: 'read' } } : options
  const sql = `CREATE TEMP VIEW "projection" AS (${projection});
    SELECT count(*) AS lignes, sum(quantite * prix) AS total, max(ville) AS ville
    FROM projection JOIN tarifs USING (produit) JOIN zones USING (code)`
  assert.deepEqual(await run('duckdb', sql, {}, { ...read, allowPreview: true }), [
    { lignes: count, total: count * 42, ville: 'Nîmes' },
  ])
  console.log(profile.label + ' | CSV et TSV, jointure de ' + count + ' lignes vérifiée.')
  if (!profile.reuseParquet) return
  try {
    const changed = files.map((item, index) => (index ? item : { ...item, format: 'tsv' }))
    await run('duckdb', sql, {}, { ...read, files: changed, status: 400 })
    if (profile.capabilities?.python?.parquet) {
      const source = '[ventes.count("*").fetchone()[0], tarifs.fetchone()[1], zones.fetchone()[1]]'
      assert.deepEqual(await run('python', source, {}, read), [count, 21, 'Nîmes'])
    } else assert.equal((await run('duckdb', sql, {}, read))[0].lignes, count)
  } finally {
    await run('duckdb', '', {}, { profile, group: { id, action: 'close' } })
  }
  await run('duckdb', sql, {}, { ...read, status: 410 })
  console.log('Relecture sans transfert, format contrôlé et fichiers libérés.')
}
