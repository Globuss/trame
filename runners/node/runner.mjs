import { stripTypeScriptTypes } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { types } from 'node:util'
import { createContext, runInContext, Script } from 'node:vm'
import { attachRust, encodeRustModules } from './rust.mjs'
import { attachPython, linkKernel, linkPython, readFrame } from './python.mjs'

const MiB = 1024 * 1024
const logLimit = 64 * 1024
const valueLimit = 2 * MiB
const promiseError = 'Les promesses ne sont pas prises en charge.'

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function request(data, live) {
  if (
    !isRecord(data) ||
    Object.keys(data).some(
      (key) =>
        ![
          'language',
          'source',
          'inputs',
          'files',
          'rustModules',
          live ? 'pythonAliases' : 'pythonBindings',
        ].includes(key),
    )
  )
    throw new Error('Requête invalide.')
  const { language, source, inputs, files, rustModules, pythonBindings } = data
  if (!['javascript', 'typescript'].includes(language) || typeof source !== 'string')
    throw new Error('Une cellule JavaScript ou TypeScript est attendue.')
  if (!Array.isArray(files) || files.length) throw new Error('Les fichiers ne sont pas pris en charge.')
  if (
    !isRecord(inputs) ||
    Object.keys(inputs).length > 500 ||
    Object.keys(inputs).some(
      (name) =>
        !/^[a-z][a-z0-9_]{0,63}$/.test(name) ||
        ['console', 'constructor', 'prototype', 'process', 'require', 'module', 'exports'].includes(
          name,
        ),
    )
  )
    throw new Error('Entrées de cellule invalides.')
  const encoded = JSON.stringify(inputs)
  if (Buffer.byteLength(source) > 2 * MiB || Buffer.byteLength(encoded) > 8 * MiB)
    throw new Error('Code ou entrées de cellule trop volumineux.')
  const rust = rustModules === undefined ? undefined : encodeRustModules(rustModules, inputs)
  let python
  if (live) python = linkKernel(data.pythonAliases, inputs, rustModules)
  else if (pythonBindings !== undefined) python = linkPython(pythonBindings, inputs, rustModules)
  return { language, source, encoded, rust, python }
}

// Cette fonction est compilée dans le contexte de la cellule. Seuls une chaîne
// JSON et le plafond du journal lui sont transmis, sans objet Node.js.
function prepare(encoded, limit) {
  Object.assign(globalThis, JSON.parse(encoded))
  let stdout = ''
  function log(...args) {
    stdout +=
      args.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(' ') +
      '\n'
    if (stdout.length > limit) throw new Error('Affichage trop long (64 Kio maximum).')
  }
  globalThis.console = { log, info: log, warn: log, error: log }
  const calls = []
  function register(alias, args = [], result = 'null') {
    if (calls.length >= 64) throw new Error('Une cellule accepte au maximum 64 liaisons de fonctions.')
    // Sans prototype, aucun toJSON ou accesseur de la cellule ne verra le relevé privé.
    const call = Object.create(null)
    call.alias = alias
    call.count = 0
    call.arguments = Object.setPrototypeOf(args, null)
    call.result = result
    calls.push(call)
    return call
  }
  return { readLog: () => stdout, calls, register }
}

function jsonValue(_key, item) {
  if (types.isPromise(item)) throw new Error(promiseError)
  if (Number.isInteger(item) && !Number.isSafeInteger(item))
    throw new Error('Entier trop grand pour JavaScript. Utilisez une chaîne.')
  if (
    (typeof item === 'number' && !Number.isFinite(item)) ||
    ['undefined', 'function', 'symbol', 'bigint'].includes(typeof item)
  )
    throw new Error('Le résultat doit être compatible avec JSON.')
  return item
}

function run({ language, source, encoded, rust, python }) {
  const code = language === 'typescript' ? stripTypeScriptTypes(source, { mode: 'transform' }) : source
  // Podman assure l’isolation. Le contexte V8 donne la valeur de la dernière
  // expression et sépare les variables de la cellule du protocole d’échange.
  const context = createContext(Object.create(null), { microtaskMode: 'afterEvaluate' })
  const { readLog, calls, register } = runInContext(`(${prepare})`, context)(encoded, logLimit)
  let script
  try {
    script = new Script(code, { filename: 'cellule.js' })
  } catch (error) {
    if (rust && error instanceof SyntaxError && error.message.startsWith('await is only valid'))
      throw new Error('Les fonctions Rust sont synchrones. Retirez « await » devant l’appel.')
    throw error
  }
  if (rust) runInContext(`(${attachRust})`, context)(rust, register)
  if (python) runInContext(`(${attachPython})`, context)(python.aliases, python.invoke, register)
  // Copier les références avant que le code puisse modifier les prototypes du contexte.
  const bindings = [...calls]
  const value = script.runInContext(context)
  const stdout = readLog()
  if (Buffer.byteLength(stdout) > logLimit) throw new Error('Affichage trop long (64 Kio maximum).')
  const result = JSON.stringify(value === undefined ? null : value, jsonValue)
  if (Buffer.byteLength(result) > valueLimit)
    throw new Error('Résultat trop volumineux (2 Mio maximum).')
  const summary = bindings.length
    ? ',"calls":' + JSON.stringify(bindings.filter((call) => call.count > 0))
    : ''
  const response = `{"value":${result},"stdout":${JSON.stringify(stdout)}${summary}}`
  if (Buffer.byteLength(response) > valueLimit + 128 * 1024)
    throw new Error('Résultat et affichage trop volumineux.')
  return response
}

function message(error) {
  try {
    const text = typeof error === 'string' ? error : error?.message
    if (typeof text === 'string' && text.trim()) return text.slice(0, 2048)
  } catch {
    // Une exception de cellule peut aussi avoir un accesseur qui lève une erreur.
  }
  return 'Erreur dans la cellule.'
}

let rejected = false
process.on('unhandledRejection', () => {
  rejected = true
})

let live = false
let response
try {
  let data
  try {
    const frame = readFrame(12 * MiB, true)
    data = frame.data
    live = frame.live
  } catch {
    throw new Error('Une seule requête JSON est attendue.')
  }
  response = run(request(data, live))
  await setImmediate()
  if (rejected) throw new Error(promiseError)
} catch (error) {
  response = JSON.stringify({ error: message(error) })
}
process.stdout.write(live ? response + '\n' : response)
// Le canal se ferme à l'initiative du serveur après lecture du résultat final.
if (live) process.stdin.resume()
