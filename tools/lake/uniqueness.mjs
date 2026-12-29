import assert from 'node:assert/strict'
import { withLakeTest } from './test-api.mjs'

// node tools/lake/uniqueness.mjs après npm run trame -- --lake
// Une mesure par méthode, de l’envoi à la réponse (démarrage du conteneur inclus).
const size = 200 * 1024 ** 2
const total = size / 40 - 1
const distinct = total - 1

function* csv() {
  yield 'id,nature,montant,secteur,lot,reference\n'
  // Le pas et le nombre de clés distinctes sont premiers entre eux.
  // La permutation évite un jeu déjà trié. Les deux colonnes n’ont aucun NULL.
  // La dernière ligne reprend exactement l'identifiant et la référence de la première.
  for (let start = 0; start < total; start += 8192) {
    const rows = []
    for (let i = start; i < Math.min(total, start + 8192); i++) {
      const n = (i * 319243) % distinct
      rows.push(10000000 + n + ',S,12000,FR,10000000,F' + String(n).padStart(9, '0') + '\n')
    }
    yield rows.join('')
  }
}

function partition(column, n) {
  // La fonction de hachage sert uniquement à répartir les lignes. Les collisions
  // ne faussent pas le résultat car le GROUP BY compare la clé complète.
  const parts = Array.from(
    { length: n },
    (_, i) =>
      `SELECT count(*) - 1 AS surplus FROM ventes WHERE hash(${column}) % ${n} = ${i}
     GROUP BY ${column} HAVING count(*) > 1`,
  )
  return `SELECT coalesce(sum(surplus),0) AS anomalies FROM (${parts.join(' UNION ALL ')})`
}

await withLakeTest(size, csv, async ({ post, request }) => {
  const start = performance.now()
  const original = await post({ action: 'import', format: 'csv' })
  assert.equal(original.total, total)
  console.log(
    'Import confirmé',
    size,
    'octets,',
    total,
    'lignes,',
    Math.round(performance.now() - start),
    'ms',
  )
  console.log(distinct, 'clés distinctes. Les deux occurrences du doublon comptent pour une anomalie.')
  const read = { action: 'read', version: original.version, alias: 'ventes' }
  const info = await post({
    ...read,
    sql: `SELECT version() AS moteur, current_setting('memory_limit') AS memoire,
    current_setting('max_temp_directory_size') AS temporaire, count(*) AS lignes,
    count(*) FILTER (WHERE id=10000000 AND reference='F000000000') AS occurrences FROM ventes`,
  })
  console.log(info.rows[0])
  assert.equal(info.rows[0].lignes, total)
  assert.equal(info.rows[0].occurrences, 2)
  const failures = []
  for (const column of ['id', 'reference']) {
    const queries = {
      'GROUP BY': `SELECT coalesce(sum(n-1),0) AS anomalies FROM (SELECT count(*) AS n FROM ventes GROUP BY ${column} HAVING count(*)>1)`,
      'COUNT DISTINCT': `SELECT count(*)-count(DISTINCT ${column}) AS anomalies FROM ventes`,
      LAG: `SELECT count(*) AS anomalies FROM (SELECT ${column} AS cle,lag(${column}) OVER (ORDER BY ${column}) AS precedent FROM ventes) WHERE cle=precedent`,
      '8 partitions': partition(column, 8),
    }
    for (const [method, sql] of Object.entries(queries)) {
      const t = performance.now()
      const { status, data } = await request({ ...read, sql })
      const ms = Math.round(performance.now() - t)
      console.log(column, method, 'HTTP', status, ms, 'ms', data.rows?.[0] ?? data.message)
      if (status === 200) {
        assert.deepEqual(data.rows, [{ anomalies: 1 }])
      } else if (status !== 413 || method === '8 partitions') {
        // Une limite des méthodes directes est une mesure. Une requête invalide
        // ou l’échec du repli exact doit être signalé à la fin de l’essai.
        failures.push({ column, method, status })
      }
    }
  }
  assert.deepEqual(failures, [])
})
