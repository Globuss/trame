import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { fixture, textFixture } from './module-fixture.mjs'

// Exclusivement des exemples fixes de test. L’application lance l’image Podman.
const runner = fileURLToPath(new URL('./runner.mjs', import.meta.url))
const flags = [
  '--no-addons',
  '--permission',
  '--allow-fs-read=./rust.mjs',
  '--allow-fs-read=./python.mjs',
  '--disable-warning=ExperimentalWarning',
]
const cell = { language: 'javascript', source: '', inputs: {}, files: [] }

function request(input, python = false) {
  const command = [process.execPath, ...flags, runner]
  if (python) command.unshift('python3', '-B', 'bridge.py')
  const child = spawnSync(command[0], command.slice(1), {
    cwd: new URL('.', import.meta.url),
    env: python
      ? { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, PYTHONPATH: '../../libs/kernels/src' }
      : {},
    input,
    encoding: 'utf8',
    maxBuffer: 3 * 1024 * 1024,
    timeout: 10000,
  })
  assert.ifError(child.error)
  assert.equal(child.status, 0, child.stderr)
  assert.equal(child.stderr, '')
  return JSON.parse(child.stdout)
}

function run(source, fields = {}) {
  return request(JSON.stringify({ ...cell, source, ...fields }), !!fields.pythonBindings)
}

// Le serveur ne ferme pas stdin entre les appels. Un résultat complet se
// termine par LF et le conteneur doit encore être joignable à cet instant.
async function live(fields, answer) {
  const child = spawn('python3', ['-B', 'bridge.py', process.execPath, ...flags, runner], {
    cwd: new URL('.', import.meta.url),
    env: { PATH: process.env.PATH },
    timeout: 10000,
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })
  const send = (payload) => child.stdin.write(JSON.stringify(payload) + '\n')
  try {
    send({ ...cell, pythonAliases: ['calculer'], ...fields })
    for await (const line of lines) {
      const message = JSON.parse(line)
      if (Object.hasOwn(message, 'invoke')) {
        send(answer(message))
        continue
      }
      assert.equal(child.exitCode, null)
      return message
    }
    assert.fail('Le runner a fermé le canal avant la réponse finale.')
  } finally {
    child.stdin.end()
    const [status] = await closed
    assert.equal(status, 0)
  }
}

test('démarre sans PATH sous l’identité prévue avec les options des tests', () => {
  const image = readFileSync(new URL('./Containerfile', import.meta.url), 'utf8')
  assert.match(image, /^USER 10001:10001$/m)
  const entrypoint = JSON.parse(image.match(/^ENTRYPOINT (\[.*\])$/m)[1])
  assert.deepEqual(entrypoint, [
    '/usr/local/bin/python3',
    '-I',
    '-B',
    '/opt/trame/bridge.py',
    '/usr/local/bin/node',
    ...flags,
    '/opt/trame/runner.mjs',
  ])
})

test('capture le journal et renvoie la dernière expression JavaScript avec les entrées JSON', () => {
  const result = run(
    'const n = ventes.length; console.log("Total", n, ventes[0]); ({n, total: ventes.reduce((s,v) => s + v.prix, 0)})',
    { inputs: { ventes: [{ prix: 7 }, { prix: 5 }] } },
  )
  assert.deepEqual(result, { value: { n: 2, total: 12 }, stdout: 'Total 2 {"prix":7}\n' })
})

test('retire les annotations TypeScript et transforme les énumérations', () => {
  const result = run('enum Unite { Douzaine = 12 }; const n: number = lots; n * Unite.Douzaine', {
    language: 'typescript',
    inputs: { lots: 3 },
  })
  assert.deepEqual(result, { value: 36, stdout: '' })
})

test('convertit uniquement une valeur finale indéfinie en null et conserve les valeurs fausses', () => {
  assert.deepEqual(run('console.info("café"); console.warn(0); console.error(false)'), {
    value: null,
    stdout: 'café\n0\nfalse\n',
  })
  assert.deepEqual(run('false'), { value: false, stdout: '' })
})

test('renvoie uniquement une erreur de cellule, sans journal ni pile d’appels', () => {
  assert.deepEqual(run('console.log("début"); throw new Error("Calcul interrompu")'), {
    error: 'Calcul interrompu',
  })
  assert.equal(run('throw new Error("a".repeat(3000))').error.length, 2048)
  assert.match(run('const resultat: number = ;', { language: 'typescript' }).error, /\S/)
})

test('refuse les valeurs hors JSON, les grands entiers et les promesses', () => {
  assert.match(run('[1, undefined]').error, /JSON/)
  assert.match(run('9007199254740992').error, /Entier/)
  assert.match(run('Promise.resolve(2)').error, /promesses/)
  assert.match(run('Promise.reject("échec"); 1').error, /promesses/)
})

test('mesure en octets UTF-8 le journal avec son retour à la ligne', () => {
  assert.equal(Buffer.byteLength(run('console.log("é".repeat(32767) + "!")').stdout), 65536)
  assert.match(run('console.log("é".repeat(32768))').error, /64 Kio/)
})

test('mesure la valeur JSON en octets UTF-8, guillemets inclus', () => {
  assert.equal(run('"é".repeat(1048575)').value.length, 1048575)
  assert.match(run('"é".repeat(1048576)').error, /2 Mio/)
})

test('accepte une requête unique sans fichier ni champ inconnu ni langage externe', () => {
  assert.match(request('{}{}').error, /JSON/)
  assert.match(run('1', { files: ['source'] }).error, /fichiers/)
  assert.match(run('1', { bindings: [] }).error, /invalide/)
  assert.match(run('1', { language: 'python' }).error, /JavaScript/)
  assert.match(run('1', { inputs: [] }).error, /Entrées/)
})

const wasm = fixture()
const add = { name: 'add', params: ['i32', 'i32'], returns: 'i32' }
const first = { name: 'first', params: ['&[f64]'], returns: 'f64' }
const rust = { namespace: 'calcul', wasm, functions: [add, first] }

const pythonBindings = [
  {
    source: `raise ValueError("Le corps du module ne doit pas être rejoué.")
def total(prix: int, quantite: int = 1) -> int:
    return prix * quantite
def echo(valeur): return valeur
def privee(): return 42`,
    names: { tarif: 'total', echo: 'echo' },
  },
]

test('relaie les appels TypeScript vers Python et compose le résultat avec Rust', async () => {
  const calls = []
  const result = await live(
    {
      language: 'typescript',
      source: 'const x: number = calculer([2,4]); console.log(calculer("Été")); calcul.add(x, 2)',
      rustModules: [rust],
    },
    (message) => {
      calls.push(message)
      return { value: calls.length === 1 ? 40 : 'Nîmes' }
    },
  )
  assert.deepEqual(calls, [
    { invoke: 'calculer', args: [[2, 4]] },
    { invoke: 'calculer', args: ['Été'] },
  ])
  assert.deepEqual(result, {
    value: 42,
    stdout: 'Nîmes\n',
    calls: [
      { alias: 'calcul.add', count: 1, arguments: ['number', 'number'], result: 'number' },
      { alias: 'calculer', count: 2, arguments: ['string'], result: 'string' },
    ],
  })
})

test('contrôle le budget UTF-8 et les réponses de session sans compter les erreurs', async () => {
  let count = 0
  const source = `
    try { calculer(undefined) } catch {}
    try { calculer("é".repeat(1048576)) } catch {}
    try { calculer(0) } catch (e) { console.log(e.message) }
    calculer("é".repeat(300000)).length`
  const result = await live({ source }, ({ args }) => {
    if (++count === 1) return { error: 'Fonction expirée.' }
    return { value: args[0] }
  })
  assert.equal(count, 2)
  assert.deepEqual(result, {
    value: 300000,
    stdout: 'Erreur dans la fonction Python « calculer ». Fonction expirée.\n',
    calls: [{ alias: 'calculer', count: 1, arguments: ['string'], result: 'string' }],
  })
  const invalid = await live({ source: 'calculer(1)' }, () => ({ value: 42, secret: 'privé' }))
  assert.match(invalid.error, /calculer.*interrompu/)
  assert.doesNotMatch(invalid.error, /privé/)
})

test('refuse les liaisons de session ambiguës ou dépourvues de canal', async () => {
  for (const fields of [
    { pythonBindings },
    { pythonAliases: ['calculer', 'calculer'] },
    { pythonAliases: ['calcul'], rustModules: [rust] },
    { pythonAliases: ['process'] },
    { inputs: { calculer: 1 } },
  ]) {
    const response = await live({ source: '42', ...fields })
    assert.match(response.error, /invalide/)
  }
  assert.match(run('42', { pythonAliases: ['calculer'] }).error, /invalide/)
  assert.deepEqual(request(JSON.stringify({ ...cell, source: '4' }, null, 2)), { value: 4, stdout: '' })
})

test('appelle les alias Python depuis TypeScript sans rejouer la cellule source', () => {
  const result = run(
    `const n: number = tarif(150, 4)
    console.log(tarif(42))
    ;[n, echo({ ville: 'Évreux', frais: [null, 0, false] }), typeof privee, typeof total, typeof process]`,
    { language: 'typescript', pythonBindings },
  )
  assert.deepEqual(result, {
    value: [600, { ville: 'Évreux', frais: [null, 0, false] }, 'undefined', 'undefined', 'undefined'],
    stdout: '42\n',
    calls: [
      { alias: 'tarif', count: 2, arguments: ['number'], result: 'number' },
      { alias: 'echo', count: 1, arguments: ['object'], result: 'object' },
    ],
  })
})

test('compose les fonctions Python et Rust et protège les noms des entrées', () => {
  const options = { pythonBindings, rustModules: [rust] }
  assert.deepEqual(run('calcul.add(tarif(8, 5), echo(2))', options), {
    value: 42,
    stdout: '',
    calls: [
      { alias: 'calcul.add', count: 1, arguments: ['number', 'number'], result: 'number' },
      { alias: 'tarif', count: 1, arguments: ['number', 'number'], result: 'number' },
      { alias: 'echo', count: 1, arguments: ['number'], result: 'number' },
    ],
  })
  assert.match(run('1', { ...options, inputs: { tarif: 2 } }).error, /déjà utilisé/)
  assert.match(
    run('1', {
      ...options,
      pythonBindings: [{ source: pythonBindings[0].source, names: { calcul: 'total' } }],
    }).error,
    /déjà utilisé/,
  )
})

test('distingue les liaisons inutilisées et les appels en échec des calculs réussis', () => {
  const options = { pythonBindings, rustModules: [rust] }
  assert.deepEqual(run('42', options), { value: 42, stdout: '', calls: [] })
  const result = run(
    `echo([1]); echo(null)
    try { echo(undefined) } catch {}
    try { tarif(9007199254740991, 2) } catch {}
    try { calcul.add(1) } catch {}
    42`,
    options,
  )
  assert.deepEqual(result.calls, [{ alias: 'echo', count: 2, arguments: ['null'], result: 'null' }])
})

test('borne les types Python transmis et ne divulgue ni valeurs ni noms de champs', () => {
  const params = Array.from({ length: 18 }, (_, i) => 'p' + i).join(', ')
  const result = run(
    `test(null, true, 7, {toJSON: () => 'confidentiel'}, [1], {prive: 9}, ...Array(12).fill(5)); 42`,
    {
      pythonBindings: [{ source: 'def f(' + params + '): return p4', names: { test: 'f' } }],
    },
  )
  assert.deepEqual(result, {
    value: 42,
    stdout: '',
    calls: [
      {
        alias: 'test',
        count: 1,
        arguments: [
          'null',
          'boolean',
          'number',
          'string',
          'array',
          'object',
          ...Array(10).fill('number'),
          'more',
        ],
        result: 'array',
      },
    ],
  })
})

test('un prototype de cellule ne peut pas modifier le relevé privé lors de sa sérialisation', () => {
  const result = run(
    `echo(true)
    Object.prototype.toJSON = () => 'confidentiel'
    Array.prototype.filter = () => []
    Array.prototype.toJSON = () => ['confidentiel']
    1`,
    { pythonBindings },
  )
  assert.deepEqual(result.calls, [
    { alias: 'echo', count: 1, arguments: ['boolean'], result: 'boolean' },
  ])
})

test('interdit les dépendances globales et signale la fonction en erreur', () => {
  const blocked = [{ source: 'taux = 0.1\ndef taxe(x): return x * taux', names: { taxe: 'taxe' } }]
  assert.match(run('taxe(10)', { pythonBindings: blocked }).error, /taxe.*autonome/)
  assert.match(
    run('tarif()', { pythonBindings }).error,
    /Erreur dans la fonction Python « tarif ». TypeError/,
  )
  assert.match(run('echo(undefined)', { pythonBindings }).error, /JSON/)
  assert.match(run('tarif(9007199254740991, 2)', { pythonBindings }).error, /Entier/)
})

test('préserve les échanges UTF-8 sur plusieurs écritures et borne les deux sens', () => {
  assert.equal(run('echo("é".repeat(300000)).length', { pythonBindings }).value, 300000)
  assert.match(run('echo("é".repeat(1048576))', { pythonBindings }).error, /Arguments Python/)
  assert.match(run('tarif("é", 1048576)', { pythonBindings }).error, /Résultat Python/)
})

test('appelle les seules fonctions Rust liées depuis TypeScript dans un contexte sans objet Node', () => {
  const result = run(
    `const n: number = calcul.add(x, 2)
    console.log(Object.keys(calcul))
    ;[n, calcul.first([1.25, 2.5]), calcul.first(new Float64Array([2.5])),
      typeof calcul.id, typeof calcul.memory, typeof process, typeof Buffer]`,
    { language: 'typescript', rustModules: [rust], inputs: { x: 40 } },
  )
  assert.deepEqual(result, {
    value: [42, 1.25, 2.5, 'undefined', 'undefined', 'undefined', 'undefined'],
    stdout: '["add","first"]\n',
    calls: [
      { alias: 'calcul.add', count: 1, arguments: ['number', 'number'], result: 'number' },
      { alias: 'calcul.first', count: 2, arguments: ['array'], result: 'number' },
    ],
  })
})

test('agrège une boucle Rust en un seul compteur de réussites', () => {
  const result = run(
    `for (let i = 0; i < 100000; i++) calcul.add(1, i)
    try { calcul.add('invalide', 2) } catch {}
    1`,
    { rustModules: [rust] },
  )
  assert.deepEqual(result.calls, [
    { alias: 'calcul.add', count: 100000, arguments: ['number', 'number'], result: 'number' },
  ])
})

test('conserve les types bool et u32 entre deux modules dans la même cellule JavaScript', () => {
  const identity = (namespace, type) => ({
    namespace,
    wasm,
    functions: [{ name: 'id', params: [type], returns: type }],
  })
  const result = run('[naturel.id(4294967295), test.id(false), test.id(true)]', {
    rustModules: [identity('naturel', 'u32'), identity('test', 'bool')],
  })
  assert.deepEqual(result, {
    value: [4294967295, false, true],
    stdout: '',
    calls: [
      { alias: 'naturel.id', count: 1, arguments: ['number'], result: 'number' },
      { alias: 'test.id', count: 2, arguments: ['boolean'], result: 'boolean' },
    ],
  })
})

test('explique les erreurs d’appel avec la fonction Rust et la position de l’argument', () => {
  const fields = { rustModules: [rust] }
  assert.match(run('calcul.add(1)', fields).error, /calcul\.add.*arguments/)
  assert.match(run('calcul.add(2, 2147483648)', fields).error, /calcul\.add.*argument 2.*i32/)
  assert.match(run('calcul.first([0, NaN])', fields).error, /calcul\.first.*argument 1.*indice 1/)
  assert.match(run('calcul.first(Array(1048577))', fields).error, /8 Mio/)
  assert.match(run('await calcul.add(1,2)', fields).error, /Retirez « await »/)
})

test('refuse les collisions, les noms ambigus et les imports WASI à l’exécution', () => {
  assert.match(run('1', { rustModules: [rust], inputs: { calcul: 1 } }).error, /déjà utilisé/)
  assert.match(run('1', { rustModules: [{ ...rust, functions: [add, add] }] }).error, /Signature/)
  const log = { name: 'log', params: [], returns: 'i32' }
  const result = run('calcul.log()', { rustModules: [{ ...rust, functions: [log] }] })
  assert.match(result.error, /calcul\.log.*WASI/)
})

function textFields(wasm, returns = 'String') {
  const functions = [
    { name: 'main', params: [], returns },
    { name: 'freed', params: [], returns: 'bool' },
  ]
  return { language: 'typescript', rustModules: [{ namespace: 'rust', wasm, functions }] }
}

test('renvoie le texte UTF-8 de main et libère seulement les chaînes Rust possédées', () => {
  const text = 'Été 100% en français, 東京 🌍\0'
  const module = textFixture(Buffer.from(text))
  const source = 'const msg: string = rust.main(); [msg, rust.freed()]'
  assert.deepEqual(run(source, textFields(module, 'str')).value, [text, false])
  assert.deepEqual(run(source, textFields(module)), {
    value: [text, true],
    stdout: '',
    calls: [
      { alias: 'rust.main', count: 1, arguments: [], result: 'string' },
      { alias: 'rust.freed', count: 1, arguments: [], result: 'boolean' },
    ],
  })
  assert.deepEqual(run(source, textFields(textFixture([]))).value, ['', true])
})

test('libère aussi les String lors d’un échec de décodage ou de validation', () => {
  const source = 'try { rust.main() } catch (e) { [e.message, rust.freed()] }'
  for (const [module, expected] of [
    [textFixture([0xc3, 0x28]), /UTF-8/],
    [textFixture([], 8, 65534), /mémoire/],
    [textFixture([], 2 * 1024 * 1024 + 1), /2 Mio/],
  ]) {
    const result = run(source, textFields(module))
    assert.match(result.value[0], expected)
    assert.equal(result.value[1], true)
    assert.deepEqual(result.calls, [{ alias: 'rust.freed', count: 1, arguments: [], result: 'boolean' }])
  }
})
