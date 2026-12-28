import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export async function verifyPythonFunctions(run, profile) {
  const source = `def total(prix: int, quantite: int = 1) -> int:
    """Calcule le montant de la commande."""
    return prix * quantite`
  const expected = [
    {
      name: 'total',
      signature: 'total(prix: int, quantite: int = 1) -> int',
      documentation: 'Calcule le montant de la commande.',
      params: ['int', 'int'],
      returns: 'int',
    },
  ]
  const published = await run('python', source, {}, { profile, details: true })
  assert.deepEqual(published.functions, expected)
  const pythonBindings = [{ source, names: { total: 'total' } }]
  const command = 'const montant: number = total(150, 4); montant'
  const options = { profile, pythonBindings, details: true }
  assert.deepEqual(await run('typescript', command, {}, options), {
    value: 600,
    stdout: '',
    calls: [{ alias: 'total', count: 1, arguments: ['number', 'number'], result: 'number' }],
  })
  assert.deepEqual(await run('javascript', 'prix.map(x => total(x))', { prix: [7, 8] }, options), {
    value: [7, 8],
    stdout: '',
    calls: [{ alias: 'total', count: 2, arguments: ['number'], result: 'number' }],
  })
  if (profile.capabilities?.python?.interactive) {
    const id = randomUUID()
    const session = (action, code = '') =>
      run('python', code, {}, { profile, details: true, session: { id, action } })
    await session('open', 'facteur = 2')
    try {
      const active = await session('run', source + '\ndef locale(x): return x * facteur')
      assert.deepEqual(active.functions, expected)
    } finally {
      await session('close')
    }
  }
  console.log(profile.label + ' : Python vers TypeScript = 600, puis JavaScript avec valeur par défaut.')
}
