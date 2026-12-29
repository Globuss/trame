import assert from 'node:assert/strict'

// Un seul module doit servir aux deux clients et à la réexécution de la cellule Rust.
export async function verifyRustFunctions(run, profile) {
  const source = `fn privee() -> i32 { 21 }
pub fn main() -> i32 { 2 * privee() }
/// Norme du vecteur.
pub fn risque(x: &[f64]) -> f64 {
    x.iter().map(|v| v * v).sum::<f64>().sqrt()
}
pub fn doubler(x: i32) -> i32 { 2 * x }
println!("Calcul initial");
main()`
  const first = await run('rust', source, {}, { details: true })
  assert.equal(first.value, 42)
  assert.equal(first.stdout, 'Calcul initial\n')
  assert.deepEqual(
    first.functions.map((fn) => fn.name),
    ['main', 'risque', 'doubler'],
  )
  assert.equal(first.functions[1].documentation, 'Norme du vecteur.')
  const { ticket } = first
  const cached = await run('rust', source, {}, { ticket, details: true })
  assert.deepEqual(cached.functions, first.functions)
  const use = (...names) => ({ rustModules: [{ namespace: 'finance', ticket, names }] })
  const value = await run(
    'typescript',
    'const n: number = finance.main(); [n, finance.risque(montants),typeof finance.doubler]',
    { montants: [3, 4] },
    { ...use('main', 'risque'), details: true },
  )
  assert.deepEqual(value, {
    value: [42, 5, 'undefined'],
    stdout: '',
    calls: [
      { alias: 'finance.main', count: 1, arguments: [], result: 'number' },
      { alias: 'finance.risque', count: 1, arguments: ['array'], result: 'number' },
    ],
  })
  assert.equal(
    await run(
      'javascript',
      'let n = 0; for(let i=0;i<10000;i++) n += finance.doubler(i); n',
      {},
      use('doubler'),
    ),
    99990000,
  )
  await run('javascript', 'finance.doubler(0.5)', {}, { ...use('doubler'), error: /i32/ })
  await run('typescript', 'finance.privee()', {}, { ...use('privee'), status: 400 })
  if (profile.pythonFunctions) await verifyMixedCalls(run, use('risque', 'doubler'))
  const hello = await run(
    'rust',
    `pub fn main() -> &'static str { "Hello World!" }
pub fn produit(a: i32, b: i32) -> String { format!("Résultat : {} €", a*b) }
main()`,
    {},
    { details: true },
  )
  assert.equal(hello.value, 'Hello World!')
  const text = await run(
    'typescript',
    'const message: string = rust.main(); [message, rust.produit(6,7),rust.produit(2,3)]',
    {},
    { rustModules: [{ namespace: 'rust', ticket: hello.ticket, names: ['main', 'produit'] }] },
  )
  assert.deepEqual(text, ['Hello World!', 'Résultat : 42 €', 'Résultat : 6 €'])
  console.log(
    'Fonctions Rust vérifiées en TypeScript et JavaScript, avec cache, tableaux et erreurs de type.',
  )
}

// Un même appel TypeScript combine les deux producteurs. Le relevé par alias
// doit rester limité aux types et au nombre d’appels, même pour les tableaux.
async function verifyMixedCalls(run, rust) {
  const source = 'def vecteur(a, b): return [a, b]'
  const options = {
    ...rust,
    pythonBindings: [{ source, names: { coordonnees: 'vecteur' } }],
    details: true,
  }
  const result = await run(
    'typescript',
    'const v: number[] = coordonnees(finance.doubler(x), y); finance.risque(v)',
    { x: 2, y: -3 },
    options,
  )
  assert.equal(result.value, 5)
  assert.equal(result.stdout, '')
  assert.deepEqual(
    result.calls.toSorted((a, b) => a.alias.localeCompare(b.alias)),
    [
      { alias: 'coordonnees', count: 1, arguments: ['number', 'number'], result: 'array' },
      { alias: 'finance.doubler', count: 1, arguments: ['number'], result: 'number' },
      { alias: 'finance.risque', count: 1, arguments: ['array'], result: 'number' },
    ],
  )
  await run('typescript', 'coordonnees(3)', {}, { ...options, error: /coordonnees.*TypeError/ })
  await run(
    'typescript',
    'finance.risque([])',
    {},
    {
      ...rust,
      pythonBindings: [{ source, names: { finance: 'vecteur' } }],
      status: 400,
    },
  )
  console.log('Appels Rust et Python dans la même cellule TypeScript, alias et traces vérifiés.')
}
