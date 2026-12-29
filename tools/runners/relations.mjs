// node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/runners/relations.mjs [--large]
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { parseNotebook } from '../../libs/domain/src/document.ts'
import { Session } from '../../apps/web/src/lib/session.ts'
import { blank, makeCell } from '../../apps/web/src/lib/templates.ts'
import { IsolatedExecution } from '../../apps/web/src/runners/application/execution.ts'
import { HttpRunners } from '../../apps/web/src/runners/infrastructure/http.ts'
import { createApp } from '../../dist/apps/api/app.js'
import { salesCsv } from '../lake/test-api.mjs'

const MiB = 1024 ** 2
const { values } = parseArgs({ options: { large: { type: 'boolean' } } })

function salesFile(rows) {
  // Les fragments identiques partagent le même Blob, même pour les 200 Mio.
  const cache = new Map()
  const parts = Array.from(salesCsv(rows), (chunk) => {
    if (!cache.has(chunk)) cache.set(chunk, new Blob([chunk]))
    return cache.get(chunk)
  })
  return new File(parts, 'source.csv')
}

const source = { ...makeCell('data', 'source_csv', ''), delimited: 'csv' }
// Une clé différente par ligne garde un vrai Parquet de plus de 2 Mio après compression.
const query = `SELECT (hash(row_number() OVER ()) % 9007199254740991)::BIGINT AS cle,
    (montant + 0.25)::DECIMAL(14,2) AS prix, DATE '2026-01-17' AS jour, NULL::VARCHAR AS vide
  FROM source_csv WHERE nature = 'S'`
const view = { ...makeCell('sql', 'ventes', query, [source.id]), engine: 'duckdb', view: true }
const python = makeCell(
  'python',
  'bilan',
  `import os
assert os.listdir('/inputs') == ['ventes.parquet']
assert 'source_csv' not in globals()
columns = [{"name": name, "type": str(kind)} for name, kind in zip(ventes.columns, ventes.types)]
count, total, day, filled = ventes.aggregate("count(*), sum(prix), min(jour), count(vide)").fetchone()
[count, str(total), day.isoformat(), filled, os.stat('/inputs/ventes.parquet').st_size, columns]`,
  [view.id],
)

async function verify(profile, http, transfers, size) {
  const rows = size / 40 - 1
  const file = salesFile(rows)
  assert.equal(file.size, size)
  assert.ok(profile?.materializeViews, 'Reconstruisez les profils Analyse et Jupyter.')
  const session = new Session(blank('Ventes', [source, view, python]))
  let closing
  session.setEnvironment(
    new IsolatedExecution(profile, {
      execute(profile, request, signal) {
        const task = http.execute(profile, request, signal)
        if (request.parquet?.action === 'close') closing = task
        return task
      },
    }),
  )
  transfers.length = 0
  const start = performance.now()
  try {
    await session.attachFile(source, file, 0)
    await session.run(python.id)
    const { results } = session.snapshot()
    assert.equal(results[view.id].value.length, 50)
    const [count, total, day, filled, bytes, columns] = results[python.id].value
    // Le premier enregistrement de salesCsv est exclu du calcul par le filtre.
    assert.equal(count, rows - 1)
    assert.equal(total, ((rows - 1) * 12000.25).toFixed(2))
    assert.equal(day, '2026-01-17')
    assert.equal(filled, 0)
    assert.ok(bytes > 2 * MiB)
    assert.deepEqual(columns, [
      { name: 'cle', type: 'BIGINT' },
      { name: 'prix', type: 'DECIMAL(14,2)' },
      { name: 'jour', type: 'DATE' },
      { name: 'vide', type: 'VARCHAR' },
    ])
    // La vue conserve l’aperçu. Le reçu décrit le fichier réellement lu par Python.
    const schema = { format: 'duckdb', columns }
    const projection = session.registry.latest(view.id)
    const calculation = session.registry.latest(python.id)
    assert.deepEqual(projection.inputs, [{ cellId: source.id, revision: 1 }])
    assert.deepEqual(projection.resource, { kind: 'table', storage: 'view', previewRows: 50, schema })
    assert.deepEqual(calculation.inputs, [{ cellId: view.id, revision: 1 }])
    assert.deepEqual(calculation.transfer, {
      name: view.name,
      cellId: view.id,
      revision: 1,
      rows: count,
      bytes,
      schema,
    })
    assert.equal(transfers.length, 3)
    assert.equal(transfers.filter(({ sent }) => sent >= size).length, profile.reuseParquet ? 1 : 3)
    assert.ok(transfers.every(({ received }) => received > 0 && received < 64 * 1024))
    console.log({
      profile: profile.id,
      size,
      count,
      total,
      parquetBytes: bytes,
      transfers,
      ms: Math.round(performance.now() - start),
    })
  } finally {
    session.clear()
    await closing
  }
}

async function verifyExample(profile, http) {
  const file = new URL('../../exemples/vue-python.trame.json', import.meta.url)
  const session = new Session(parseNotebook(readFileSync(file, 'utf8')))
  session.setEnvironment(new IsolatedExecution(profile, http))
  try {
    await session.run()
    const { ventes, bilan } = session.snapshot().results
    assert.equal(ventes.value.length, 50)
    assert.deepEqual(bilan.value, [{ ventes: 1_000_000, total_euros: '12500000.00' }])
    console.log('Carnet d’exemple vérifié sur un million de ventes.')
  } finally {
    session.clear()
  }
}

// API éphémère, sans carnet, données ou volume de stockage de l’utilisateur.
const app = await createApp({
  HOST: '127.0.0.1',
  TRAME_RUNNERS: readFileSync(new URL('../../.runners.generated.local', import.meta.url), 'utf8'),
})
try {
  await app.listen(0, '127.0.0.1')
  const origin = await app.getUrl()
  const transfers = []
  const http = new HttpRunners(async (path, options) => {
    const response = await fetch(origin + path, { ...options, headers: { ...options.headers, origin } })
    if (options.body)
      transfers.push({
        sent: options.body.size,
        received: Number(response.headers.get('content-length')),
      })
    return response
  })
  const catalog = await http.catalog(AbortSignal.timeout(10000))
  assert.ok(catalog.available, 'Démarrez Podman rootless.')
  for (const id of ['analyse', 'jupyter']) {
    const profile = catalog.profiles.find((p) => p.id === id)
    await verify(profile, http, transfers, 400_000 * 40)
    if (id === 'analyse') await verifyExample(profile, http)
    if (values.large && id === 'jupyter') {
      assert.ok(profile.reuseParquet)
      await verify(profile, http, transfers, 200 * MiB)
    }
  }
} finally {
  await app.close()
}
