import { spawnSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { WASI } from 'node:wasi'
import { discover, prelude } from './exports.mjs'

const MiB = 1024 * 1024
const read = (file) => readFileSync(file, 'utf8')
const maxLog = 64 * 1024
const maxValue = 2 * MiB
const moduleFile = '/tmp/cell.wasm'

function compile(source, functions) {
  // Une seule ligne avant la cellule, même avec plusieurs fonctions liées.
  const header = 'use trame_cell::{json, Value}; fn main() { trame_cell::run(|inputs: Value| {'
  const result = spawnSync(
    '/rust/bin/rustc',
    [
      '--sysroot',
      '/rust',
      '--target',
      'wasm32-wasip1',
      '--edition=2021',
      '--crate-name',
      'cell',
      '--extern',
      'trame_cell=/bridge/libtrame_cell.rlib',
      '-L',
      'dependency=/bridge',
      '-C',
      'opt-level=2',
      '-C',
      'panic=abort',
      '-C',
      'strip=symbols',
      '-C',
      'codegen-units=1',
      '--error-format=short',
      '--color=never',
      '-A',
      'warnings',
      '-o',
      moduleFile,
      '-',
    ],
    {
      input: header + prelude(functions) + '\n' + source + '\n}); }\n',
      maxBuffer: maxLog,
      env: { PATH: '/rust/bin:/usr/bin', TMPDIR: '/tmp', LC_ALL: 'C' },
      encoding: 'utf8',
    },
  )
  if (result.status !== 0) {
    const detail = result.stderr?.split('\n').find((line) => line.includes('error'))
    const message = detail?.replace(
      /^<anon>:(\d+):(\d+): /,
      (_, line, col) => 'ligne ' + Math.max(1, Number(line) - 1) + ', colonne ' + col + ' ',
    )
    throw new Error(
      'Compilation Rust impossible. ' + (message || 'Vérifiez le code et les limites du profil.'),
    )
  }
  return readFileSync(moduleFile)
}

async function run(bytes, inputs) {
  // WASI ne reçoit ni répertoire préouvert ni environnement. Podman reste la frontière d’isolation.
  writeFileSync('/tmp/in', inputs)
  const stdin = openSync('/tmp/in', 'r')
  const stdout = openSync('/tmp/out', 'w')
  const stderr = openSync('/tmp/err', 'w')
  try {
    const wasi = new WASI({ version: 'preview1', stdin, stdout, stderr, returnOnExit: true })
    const { instance } = await WebAssembly.instantiate(bytes, wasi.getImportObject())
    if (wasi.start(instance) !== 0) throw new Error()
  } catch {
    const detail = statSync('/tmp/err').size <= maxLog ? read('/tmp/err').trim() : ''
    throw new Error(
      'Échec du calcul Rust. ' + (detail || 'Vérifiez les entrées et les limites du profil.'),
    )
  } finally {
    for (const fd of [stdin, stdout, stderr]) closeSync(fd)
  }
  if (statSync('/tmp/out').size > maxValue + maxLog + 2 || statSync('/tmp/err').size > maxLog)
    throw new Error('Résultat ou affichage Rust trop volumineux.')
  const output = read('/tmp/out').trimEnd()
  const boundary = output.lastIndexOf('\n')
  if (boundary < 0) throw new Error('Aucun résultat Rust.')
  const stdoutText = output.slice(0, boundary) + read('/tmp/err')
  if (Buffer.byteLength(stdoutText) > maxLog) throw new Error('Affichage trop long (64 Kio maximum).')
  const value = output.slice(boundary + 1)
  if (Buffer.byteLength(value) > maxValue) throw new Error('Résultat trop volumineux (2 Mio maximum).')
  JSON.parse(value, (_, v) => {
    if (
      typeof v === 'number' &&
      (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))
    )
      throw new Error('Nombre incompatible avec JavaScript. Transmettez les grands entiers en texte.')
    return v
  })
  return '{"value":' + value + ',"stdout":' + JSON.stringify(stdoutText) + '}'
}

try {
  const { language, source, inputs, files, wasm } = JSON.parse(read(0))
  if (
    language !== 'rust' ||
    typeof source !== 'string' ||
    Buffer.byteLength(source) > 2 * MiB ||
    !inputs ||
    typeof inputs !== 'object' ||
    Array.isArray(inputs) ||
    !Array.isArray(files) ||
    files.length
  )
    throw new Error('Une cellule Rust avec des entrées JSON est attendue.')
  const values = JSON.stringify(inputs)
  if (Buffer.byteLength(values) > 8 * MiB) throw new Error('Entrées trop volumineuses.')
  const functions = wasm ? [] : discover(source)
  const bytes = wasm ? Buffer.from(wasm, 'base64') : compile(source, functions)
  let response = await run(bytes, values)
  // Les petites compilations peuvent être réutilisées par le carnet en mémoire.
  if (!wasm && bytes.length <= 384 * 1024 && Buffer.byteLength(response) < 1.5 * MiB) {
    const descriptors = functions.length ? ',"functions":' + JSON.stringify(functions) : ''
    response = response.slice(0, -1) + descriptors + ',"wasm":"' + bytes.toString('base64') + '"}'
  }
  process.stdout.write(response)
} catch (error) {
  process.stdout.write(
    JSON.stringify({ error: (error.message || 'Échec du calcul Rust.').slice(0, 2048) }),
  )
}
