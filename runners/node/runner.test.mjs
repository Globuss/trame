import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// Exclusivement des exemples fixes de test. L’application lance l’image Podman.
const runner = fileURLToPath(new URL('./runner.mjs', import.meta.url))
const flags = ['--no-addons', '--permission', '--disable-warning=ExperimentalWarning']
const cell = { language: 'javascript', source: '', inputs: {}, files: [] }

function request(input) {
  const child = spawnSync(process.execPath, [...flags, runner], {
    env: {},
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
  return request(JSON.stringify({ ...cell, source, ...fields }))
}

test('démarre sans PATH sous l’identité prévue avec les options des tests', () => {
  const image = readFileSync(new URL('./Containerfile', import.meta.url), 'utf8')
  assert.match(image, /^USER 10001:10001$/m)
  const entrypoint = JSON.parse(image.match(/^ENTRYPOINT (\[.*\])$/m)[1])
  assert.deepEqual(entrypoint, ['/usr/local/bin/node', ...flags, '/opt/trame/runner.mjs'])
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

test('accepte une requête unique sans fichier, liaison de fonction ni langage externe', () => {
  assert.match(request('{}{}').error, /JSON/)
  assert.match(run('1', { files: ['source'] }).error, /fichiers/)
  assert.match(run('1', { bindings: [] }).error, /invalide/)
  assert.match(run('1', { language: 'python' }).error, /JavaScript/)
  assert.match(run('1', { inputs: [] }).error, /Entrées/)
})
