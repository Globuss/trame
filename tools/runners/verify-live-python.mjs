import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyLivePython(run, profile) {
  const id = randomUUID()
  const publication = randomUUID()
  const python = (action, source, options = {}) =>
    run('python', source, {}, { profile, session: { id, action }, ...options })
  const js = (language, source, options = {}) =>
    run(
      language,
      source,
      {},
      {
        profile,
        pythonSession: { id, bindings: [{ name: 'analyse', alias: 'mesure', publication }] },
        ...options,
      },
    )
  await python('open', 'import numpy as np\ncoefficient = 1.2\nhistorique = []')
  try {
    const source = `def analyse(valeurs: list[int]):
    historique.append(len(valeurs))
    return {"moyenne": np.mean(valeurs), "ajuste": np.mean(valeurs) * coefficient}`
    const { functions } = await python('run', source, { publication, details: true })
    assert.equal(functions[0].name, 'analyse')
    const result = await js(
      'typescript',
      'const a: number = mesure([10,20,30]).ajuste; [a, mesure([2,4]).moyenne]',
      { details: true },
    )
    assert.deepEqual(result.value, [24, 3])
    assert.deepEqual(result.calls, [
      { alias: 'mesure', count: 2, arguments: ['array'], result: 'object' },
    ])
    assert.deepEqual(await python('run', 'coefficient = 2\nhistorique'), [3, 2])
    assert.equal(await js('javascript', 'mesure([21]).ajuste'), 42)
    await python('run', 'def analyse(valeurs): return 0', { publication: randomUUID() })
    await js('typescript', 'mesure([42])', { error: /remplacée|expirée/ })
    assert.deepEqual(await python('run', 'historique'), [3, 2, 1])
    // Le tableau de 32 Mio reste dans Python. Seul l'agrégat revient à l'appelant.
    const table = randomUUID()
    await python('run', 'data = np.arange(4194304, dtype=np.int64)\ndef somme(): return data.sum()', {
      publication: table,
    })
    assert.equal(
      await js('typescript', 'somme()', {
        pythonSession: { id, bindings: [{ name: 'somme', alias: 'somme', publication: table }] },
      }),
      8796090925056,
    )
  } finally {
    await python('close', '')
  }
  await js('javascript', 'mesure([42])', { status: 410 })
  console.log(
    'Appels TypeScript et JavaScript sur le kernel Python actif, NumPy, état partagé et expiration vérifiés.',
  )
}
