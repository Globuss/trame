import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { withLakeTest } from './test-api.mjs'

const large = process.argv.includes('--large')
const size = (large ? 200 : 5) * 1024 ** 2
const total = size / 40 - 1

// Un fragment à la fois, sans créer de fichier ni assembler les 200 Mio côté client.
function* csv() {
  yield 'id,nature,montant,secteur,lot,reference\n'
  yield '10000000,L,10000,FR,10000000,F000000000\n'
  const line = '10000001,S,12000,FR,10000001,F000000001\n'
  const chunk = line.repeat(16384)
  let left = total - 1
  for (; left >= 16384; left -= 16384) yield chunk
  if (left) yield line.repeat(left)
}

await withLakeTest(size, csv, async ({ post, restart }) => {
  const original = await post({ action: 'import', format: 'csv' })
  assert.equal(original.total, total)
  assert.equal(original.rows.length, 50)
  console.log('Import confirmé,', total, 'lignes et 50 lignes en aperçu.')
  const write = {
    action: 'replace',
    column: 'nature',
    from: 'L',
    to: 'LOL',
    expected: original.version,
    operationId: randomUUID(),
  }
  const next = await post(write)
  assert.equal(next.changed, 1)
  assert.deepEqual(next.versions, [next.version, original.version])
  await restart()
  const replay = await post(write)
  assert.deepEqual(replay.versions, next.versions)
  await post({ ...write, operationId: randomUUID() }, 409)
  for (const [version, nature] of [
    [original.version, 'L'],
    [next.version, 'LOL'],
  ]) {
    const query = await post({
      action: 'read',
      version,
      alias: 'ventes',
      sql: `WITH base AS (SELECT ventes.nature FROM ventes)
        SELECT nature, count(*) AS nb FROM base GROUP BY nature ORDER BY nb`,
    })
    assert.deepEqual(query.rows, [
      { nature, nb: 1 },
      { nature: 'S', nb: total - 1 },
    ])
    assert.equal(query.version, version)
    assert.deepEqual(query.versions, next.versions)
  }
  const preview = await post({ action: 'read', alias: 'ventes', sql: 'SELECT * FROM ventes' })
  assert.equal(preview.truncated, true)
  assert.equal(preview.rows.length, 50)
  const changes = await post({
    action: 'read',
    version: next.version,
    sql: `SELECT change_type, id, nature FROM lac.table_changes('donnees', ${next.version}, ${next.version})
      ORDER BY change_type`,
  })
  assert.deepEqual(changes.rows, [
    { change_type: 'update_postimage', id: 10000000, nature: 'LOL' },
    { change_type: 'update_preimage', id: 10000000, nature: 'L' },
  ])
  console.log('Agrégats du carnet, aperçu borné et valeurs avant et après correction vérifiés.')
  await post({ action: 'read', sql: 'DELETE FROM donnees' }, 400)
  console.log('Reprise, versions, correction unique, conflit et lecture seule vérifiés.')
})
