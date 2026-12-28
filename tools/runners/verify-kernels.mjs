import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

async function measured(run, count = 1) {
  const ms = []
  for (let i = 0; i < count; ++i) {
    const start = performance.now()
    assert.equal(await run(), 42)
    ms.push(Math.round(performance.now() - start))
  }
  return ms.sort((a, b) => a - b)[Math.floor(count / 2)]
}

export async function verifyKernels(run, profile, bytes, count) {
  const isolated = (language, source, inputs = {}, options = {}) =>
    run(language, source, inputs, { profile, ...options })
  function session(language) {
    const id = randomUUID()
    return (action, source = '', inputs = {}, options = {}) =>
      isolated(language, source, inputs, {
        ...options,
        session: {
          id,
          action,
          ...(['complete', 'inspect'].includes(action) && { cursor: Array.from(source).length }),
        },
      })
  }
  const py = session('python')
  const r = session('r')
  const nativeMs = await measured(() => run('python', '21 * 2'), 5)
  const coldMs = await measured(() => py('open', 'base_trame = 21\nbase_trame * 2'))
  const warmMs = await measured(() => py('run', 'base_trame * 2'), 5)
  console.log({ nativeMs, coldMs, warmMs })
  const code = 'base_trame <- 41\nbase_trame + 1'
  assert.equal(await r('open', code), 42)
  const values = await Promise.all([py('run', 'base_trame'), r('run', 'base_trame')])
  assert.deepEqual(values, [21, 41])
  for (const kernel of [py, r]) {
    const options = await kernel('complete', 'base_tra')
    assert.ok(options.includes('base_trame'))
    const text = await kernel('inspect', 'sum')
    assert.equal(typeof text, 'string')
    assert.ok(text.length > 0)
  }
  await py('run', '1/0', {}, { error: /ZeroDivisionError/ })
  const rows = await py('run', 'import pandas as pd\npd.DataFrame({"n": [base_trame, autre]})', {
    autre: 20,
  })
  assert.deepEqual(rows, [{ n: 21 }, { n: 20 }])
  const report = await r('run', 'data.frame(total = sum(lignes$n) + 1)', { lignes: rows })
  assert.deepEqual(report, [{ total: 42 }])
  assert.equal(
    await isolated('typescript', 'const n: number = bilan[0].total; n', { bilan: report }),
    42,
  )
  assert.equal(await isolated('python', '"base_trame" in globals()'), false)
  await Promise.all([py('close'), r('close')])
  await py('run', 'base_trame', {}, { status: 410 })
  const next = session('python')
  assert.equal(await next('open', '"base_trame" in globals()'), false)
  await next('close')
  console.log(
    'Sessions Python et R, aide interactive, reprise après erreur et transmission à TypeScript vérifiées.',
  )
  const id = randomUUID()
  const sql = await isolated(
    'duckdb',
    'SELECT count(*) AS n FROM essai',
    {},
    {
      parquet: bytes,
      group: { id, action: 'store' },
    },
  )
  assert.deepEqual(sql, [{ n: count }])
  const read = { files: [{ name: 'ventes', size: bytes.length }], group: { id, action: 'read' } }
  assert.equal(await isolated('python', 'ventes.count("*").fetchone()[0]', {}, read), count)
  await isolated('duckdb', '', {}, { group: { id, action: 'close' } })
  await isolated('duckdb', 'SELECT 1', {}, { ...read, status: 410 })
  console.log('Parquet transféré une seule fois, relu par Python sous un autre nom et libéré.')
}
