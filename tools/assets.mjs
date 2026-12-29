import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
const dest = path.resolve(import.meta.dirname, '../apps/web/public/kernels')
for (const [dir, module, files] of [
  [
    'python',
    'pyodide',
    ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'],
  ],
  ['sql', 'sql.js/dist', ['sql-wasm.wasm']],
  ['duckdb', '@duckdb/duckdb-wasm/dist', ['duckdb-browser-eh.worker.js', 'duckdb-eh.wasm']],
]) {
  await mkdir(path.join(dest, dir), { recursive: true })
  await Promise.all(
    files.map((file) =>
      copyFile(
        path.join(import.meta.dirname, '../node_modules', module, file),
        path.join(dest, dir, file),
      ),
    ),
  )
}

// Les notices accompagnent les formateurs du navigateur, y compris dans l'image de production.
const formatterNotices = [
  '@codemirror/commands/LICENSE',
  'prettier/LICENSE',
  'prettier/THIRD-PARTY-NOTICES.md',
  'jsonc-parser/LICENSE.md',
  'sql-formatter/LICENSE',
  'nearley/LICENSE.txt',
  'moo/LICENSE',
  '@wasm-fmt/ruff_fmt/LICENSE-MIT',
  '@wasm-fmt/runtime/LICENSE-MIT',
  '@scalar/rust-fmt/LICENSE',
  '@scalar/rust-fmt/licenses/NOTICE.md',
  '@scalar/rust-fmt/licenses/rust-LICENSE-MIT',
  '@scalar/rust-fmt/licenses/rust-LICENSE-APACHE',
  '@scalar/rust-fmt/licenses/option-ext-LICENSE-MPL-2.0',
  '@bjorn3/browser_wasi_shim/LICENSE-MIT',
  'brotli-dec-wasm/LICENSE-MIT.txt',
]
const notices = await Promise.all(
  formatterNotices.map(async (file) => {
    const text = await readFile(path.join(import.meta.dirname, '../node_modules', file), 'utf8')
    return file + '\n\n' + text
  }),
)
await writeFile(path.join(dest, 'formatters.txt'), notices.join('\n\n'))

// Les fichiers déjà disponibles et intègres permettent une reconstruction hors ligne.
async function prepareAsset(file, url, expected) {
  const valid = (bytes) => bytes && createHash('sha256').update(bytes).digest('hex') === expected
  if (valid(await readFile(file).catch(() => undefined))) return
  const response = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw new Error(path.basename(file) + ' indisponible (' + response.status + ').')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!valid(bytes)) throw new Error('Empreinte SHA-256 inattendue pour ' + path.basename(file))
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, bytes)
}

const extensions = {
  parquet: '4845705bbd69fc9ad52878d96a505c73cae4a6c509822079cc2413e5eb437f95',
  json: '993b19f7929cc305b2529c548f2842e8e7a5b112d1c88f31c84798b51901ca16',
}
for (const [name, digest] of Object.entries(extensions)) {
  const suffix = 'v1.5.4/wasm_eh/' + name + '.duckdb_extension.wasm'
  await prepareAsset(
    path.join(dest, 'duckdb', suffix),
    'https://extensions.duckdb.org/' + suffix,
    digest,
  )
}

// Le verrou du paquet npm fixe les wheels compatibles avec cette version de CPython/Wasm.
const python = path.join(dest, 'python')
const { version } = JSON.parse(
  await readFile(path.join(import.meta.dirname, '../node_modules/pyodide/package.json'), 'utf8'),
)
const { packages } = JSON.parse(await readFile(path.join(python, 'pyodide-lock.json'), 'utf8'))
const wheels = new Set(['numpy', 'pandas'])
for (const name of wheels) {
  const wheel = packages[name]
  if (
    !wheel?.version ||
    !/^[\w.-]+\.whl$/.test(wheel.file_name) ||
    !wheel.file_name.startsWith(name.replaceAll('-', '_') + '-' + wheel.version + '-') ||
    !/^[a-f0-9]{64}$/.test(wheel.sha256)
  )
    throw new Error('Paquet Pyodide absent ou invalide dans le verrou npm. ' + name)
  for (const dep of wheel.depends) wheels.add(dep)
}
await Promise.all(
  [...wheels].map((name) => {
    const { file_name, sha256 } = packages[name]
    return prepareAsset(
      path.join(python, file_name),
      'https://cdn.jsdelivr.net/pyodide/v' + version + '/full/' + file_name,
      sha256,
    )
  }),
)
