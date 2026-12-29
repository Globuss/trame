// node_modules/.bin/tsx --tsconfig apps/web/tsconfig.json tools/lake/quality.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { compareVersions } from '../../apps/web/src/lake/compareVersions.ts'
import { Session } from '../../apps/web/src/lib/session.ts'
import { blank, makeCell } from '../../apps/web/src/lib/templates.ts'
import { salesCsv, withLakeTest } from './test-api.mjs'

const file = 'id,prix\n1,10\n2,\n2,30\n'
const source = { ...makeCell('data', 'ventes', ''), delimited: 'csv', lakeId: 'c'.repeat(64) }
const parameter = makeCell(
  'parameter',
  'seuil',
  JSON.stringify({ kind: 'number', label: 'Seuil', value: 15 }),
)
const before = {
  ...makeCell('sql', 'avant', 'SELECT * FROM ventes@v1 WHERE prix >= (SELECT value FROM seuil)', [
    source.id,
    parameter.id,
  ]),
  engine: 'duckdb',
  view: true,
}

function check(input, kind, column, threshold) {
  return makeCell('quality', kind, JSON.stringify({ kind, column, threshold, severity: 'warning' }), [
    input.id,
  ])
}

function openTestNotebook(doc, post) {
  const query = (_key, _identity, version, sql, alias) => post({ action: 'read', version, sql, alias })
  const browser = {
    run() {
      throw new Error('Un aperçu a été transmis au navigateur.')
    },
    dispose() {},
  }
  return new Session(doc, false, browser, 'local', { query })
}

await withLakeTest(
  Buffer.byteLength(file),
  () => [file],
  async ({ post, restart }) => {
    const original = await post({ action: 'import', format: 'csv' })
    const read = (_key, version, sql) => post({ action: 'read', version, sql })
    const controls = [
      check(source, 'required', 'prix'),
      check(source, 'unique', 'id'),
      check(before, 'maximum', 'prix', 25),
    ]
    const { id } = source
    const doc = blank('Qualité', [source, parameter, before, ...controls])
    const open = (doc) => openTestNotebook(doc, post)
    const session = open(doc)
    await session.run()
    const verdicts = (session) =>
      controls.map((cell) => session.snapshot().results[cell.id].value[0].anomalies)
    assert.deepEqual(verdicts(session), [1, 1, 1])
    const snapshot = session.snapshot()
    const anomalies = (index) =>
      session.inspectAnomalies(controls[index].id, snapshot.results[controls[index].id])
    assert.deepEqual(await anomalies(0), [{ id: 2, prix: null }])
    assert.deepEqual(await anomalies(1), [
      { id: 2, prix: null },
      { id: 2, prix: 30 },
    ])
    assert.equal(session.snapshot(), snapshot)
    const corrected = await post({
      action: 'replace',
      column: 'prix',
      from: null,
      to: '20',
      expected: original.version,
      operationId: randomUUID(),
    })
    session.activateVersionedTable(id, source.lakeId, corrected)
    assert.equal(session.snapshot().results[controls[0].id].stale, true)
    assert.ok(!session.snapshot().results[controls[2].id].stale)
    await assert.rejects(() => anomalies(0))
    assert.deepEqual(await anomalies(2), [{ id: 2, prix: 30 }])
    await session.refresh()
    assert.deepEqual(verdicts(session), [0, 1, 1])
    await restart()
    const version = corrected.version
    // Trois valeurs distinctes permettent de détecter aussi bien la lecture
    // du dernier instantané (60) que la capture par la CTE locale (123).
    const pinned = {
      ...makeCell(
        'sql',
        'total_initial',
        `WITH ventes AS (SELECT 123 AS prix)
        SELECT SUM(t.prix) AS total FROM ventes@v1 t`,
        [source.id],
      ),
      engine: 'duckdb',
    }
    const collision = open(blank('Historique', [source, pinned]))
    await collision.run(pinned.id)
    assert.deepEqual(collision.snapshot().results[pinned.id].value, [{ total: 40 }])
    assert.equal(collision.registry.latest(pinned.id).lake.version, original.version)
    const result = await read('', version)
    assert.deepEqual(await compareVersions('', source.lakeId, result, { read }), {
      previous: original.version,
      count: 1,
      column: 'prix',
      before: 'Non renseigné',
      after: '20',
    })
    const variation = check(source, 'variation', 'prix', 20)
    const reopened = open({ ...doc, cells: [...doc.cells, variation] })
    await reopened.run()
    const row = reopened.snapshot().results[variation.id].value[0]
    assert.deepEqual(row, {
      total: 1,
      anomalies: 1,
      status: 'warning',
      previousVersion: original.version,
      version,
      previous: 40,
      current: 60,
      measure: 50,
    })
    assert.deepEqual(verdicts(reopened), [0, 1, 1])
    assert.equal(reopened.snapshot().results[before.id].lake.version, original.version)
    console.log(
      'Contrôles avant et après correction NULL, vue paramétrée sur v1, reprise et variation de 40 à 60 vérifiés.',
    )
  },
)

if (process.argv.includes('--large')) {
  const size = 200 * 1024 ** 2
  const total = size / 40 - 1
  await withLakeTest(
    size,
    () => salesCsv(total),
    async ({ post, restart }) => {
      const imported = await post({ action: 'import', format: 'csv' })
      assert.equal(imported.total, total)
      const control = check(source, 'maximum', 'montant', 11000)
      const session = openTestNotebook(blank('Ventes', [source, control]), post)
      await session.run()
      const snapshot = session.snapshot()
      const verdict = snapshot.results[control.id]
      assert.equal(verdict.value[0].total, total)
      assert.equal(verdict.value[0].anomalies, total - 1)
      const rows = await session.inspectAnomalies(control.id, verdict)
      assert.equal(rows.length, 20)
      assert.ok(rows.every((row) => row.montant === 12000))
      assert.equal(session.snapshot(), snapshot)
      console.log(total, 'lignes contrôlées, 20 lignes consultées sans nouvelle cellule.')

      const write = {
        action: 'replace',
        column: 'nature',
        from: 'S',
        to: 'LOL',
        expected: imported.version,
        operationId: randomUUID(),
      }
      const start = performance.now()
      const corrected = await post(write)
      const count = total - 1
      assert.equal(corrected.changed, count)
      assert.deepEqual(corrected.versions, [corrected.version, imported.version])
      console.log(
        count,
        'remplacements dans une transaction en',
        Math.round(performance.now() - start),
        'ms.',
      )
      await restart()
      const replay = await post(write)
      assert.deepEqual(replay.snapshots, corrected.snapshots)
      assert.equal(replay.changed, count)
      await post({ ...write, operationId: randomUUID() }, 409)
      const read = (_key, version, sql) => post({ action: 'read', version, sql })
      const t = performance.now()
      const summary = await compareVersions('', source.lakeId, replay, { read })
      assert.deepEqual(summary, {
        previous: imported.version,
        count,
        column: 'nature',
        before: write.from,
        after: write.to,
      })
      console.log('Comparaison vérifiée en', Math.round(performance.now() - t), 'ms.')
    },
  )
}
