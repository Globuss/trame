// node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/python.mjs [--large]
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Session } from '../../apps/web/src/lib/session.ts'
import { blank, makeCell } from '../../apps/web/src/lib/templates.ts'
import { exportRegistry } from '../../apps/web/src/lib/registry-export.ts'
import { IsolatedExecution } from '../../apps/web/src/runners/application/execution.ts'
import { HttpRunners } from '../../apps/web/src/runners/infrastructure/http.ts'
import { salesCsv, withLakeTest } from './test-api.mjs'

const large = process.argv.includes('--large')
const size = large ? 200 * 1024 ** 2 : 4000
const total = size / 40 - 1
const csv = () => salesCsv(total)
const source = { ...makeCell('data', 'ventes', ''), delimited: 'csv' }
const threshold = makeCell(
  'parameter',
  'seuil',
  JSON.stringify({ kind: 'number', label: 'Seuil', value: 9000 }),
)
const select = (table) => `SELECT montant FROM ${table}
 WHERE nature = 'S' AND montant > (SELECT value FROM seuil)`
const filtered = {
  ...makeCell('sql', 'filtre', select('ventes'), [source.id, threshold.id]),
  engine: 'duckdb',
  view: true,
}
const view = {
  ...makeCell(
    'sql',
    'projection',
    `SELECT
  (hash(row_number() OVER ()) % 9007199254740991)::BIGINT AS cle,
  (montant + 0.25)::DECIMAL(14,2) AS prix FROM filtre`,
    [filtered.id],
  ),
  engine: 'duckdb',
  view: true,
}
const python = makeCell(
  'python',
  'bilan',
  `import os
assert os.listdir('/inputs') == ['projection.parquet']
assert not os.path.exists('/lake/catalog.duckdb')
assert not {'ventes','seuil','filtre'}.intersection(globals())
assert projection.columns == ['cle','prix']
n, minimum = projection.aggregate('count(*), min(prix)').fetchone()
[n, str(minimum), os.stat('/inputs/projection.parquet').st_size]`,
  [view.id],
)

async function verify({ id, post, restart, origin }) {
  const localNotebookId = randomUUID()
  const doc = blank('Ventes', [source, threshold, filtered, view, python])
  const tableId = createHash('sha256')
    .update('trame:table:v1/' + id)
    .digest('hex')
  const slot = 'trame:ducklake:1:' + localNotebookId + '/' + source.id
  // Même résolution de clé que l'onglet, sans jamais toucher une table existante.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => (key === slot ? id : null) },
  })
  const transfers = []
  const http = new HttpRunners(async (path, options) => {
    const address = await origin()
    const response = await fetch(address + path, {
      ...options,
      headers: { ...options.headers, origin: address },
    })
    if (options.body)
      transfers.push({
        sent: options.body.size,
        received: Number(response.headers.get('content-length')),
      })
    return response
  })
  const query = async (binding, identity, version, sql, alias) => {
    assert.equal('trame:ducklake:1:' + binding, slot)
    assert.equal(identity, tableId)
    return post({ action: 'read', version, sql, alias })
  }
  // Les lectures ordinaires passent par le port DuckLake de l'essai.
  const notebook = new Session(doc, false, undefined, localNotebookId, {
    query,
  })
  async function check(version) {
    transfers.length = 0
    await notebook.run(python.id)
    const { results } = notebook.snapshot()
    const output = results[python.id]
    const [rows, min, bytes] = output.value
    const receipt = notebook.registry.latest(python.id)
    assert.equal(rows, version === 2 ? total : total - 1)
    assert.equal(min, version === 2 ? '10000.25' : '12000.25')
    assert.equal(results[view.id].value.length, 50)
    assert.equal(receipt.transfer.rows, rows)
    assert.equal(receipt.transfer.bytes, bytes)
    assert.equal(receipt.transfer.revision, results[view.id].revision)
    assert.deepEqual(receipt.transfer.schema.columns, [
      { name: 'cle', type: 'BIGINT' },
      { name: 'prix', type: 'DECIMAL(14,2)' },
    ])
    if (version) {
      assert.deepEqual(receipt.lake, { tableId, version })
      assert.deepEqual(receipt.transfer.lake, receipt.lake)
      assert.equal(results[view.id].schema.format, 'duckdb')
      assert.equal(transfers.length, 1)
      assert.ok(transfers[0].sent < 16384 && transfers[0].received < 16384)
      assert.ok(!JSON.stringify(notebook.snapshot()).includes(id))
      const serialized = exportRegistry(notebook.registry)
      assert.ok(!serialized.includes(id) && !serialized.includes(slot))
      assert.deepEqual(JSON.parse(serialized)[0].lake, { tableId, version })
    } else assert.equal(receipt.transfer.lake, undefined)
    if (large) assert.ok(bytes > 2 * 1024 ** 2)
    console.log({ version: version ?? 'csv', rows, bytes, python: transfers.at(-1) })
  }
  try {
    const catalog = await http.catalog(AbortSignal.timeout(10000))
    const profile = catalog.profiles.find((p) => p.id === (large ? 'jupyter' : 'analyse'))
    assert.ok(profile?.materializeViews)
    notebook.setEnvironment(new IsolatedExecution(profile, http))
    if (!large) {
      await notebook.attachFile(source, new File([...csv()], 'ventes.csv'), 0)
      await check()
    }
    const original = await post({ action: 'import', format: 'csv' })
    notebook.activateVersionedTable(source.id, tableId, original)
    await check(1)
    const corrected = await post({
      action: 'replace',
      column: 'nature',
      from: 'L',
      to: 'S',
      expected: 1,
      operationId: randomUUID(),
    })
    assert.equal(corrected.changed, 1)
    notebook.activateVersionedTable(source.id, tableId, corrected)
    await check(2)
    await restart()
    notebook.dispatch({ type: 'update', id: filtered.id, patch: { source: select('ventes@v1') } })
    await check(1)
    assert.equal((await post({ action: 'read' })).version, 2)
  } finally {
    notebook.clear()
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
}

await withLakeTest(size, csv, verify, { runners: true })
