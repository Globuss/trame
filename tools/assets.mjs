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

// Pin the matching signed extension at build time. Browsers only load local assets.
const suffix = 'v1.5.4/wasm_eh/parquet.duckdb_extension.wasm'
const extension = path.join(dest, 'duckdb', suffix)
const expected = '4845705bbd69fc9ad52878d96a505c73cae4a6c509822079cc2413e5eb437f95'
function valid(bytes) {
  return bytes && createHash('sha256').update(bytes).digest('hex') === expected
}
if (!valid(await readFile(extension).catch(() => undefined))) {
  const response = await fetch('https://extensions.duckdb.org/' + suffix, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok) throw new Error('Extension Parquet indisponible (' + response.status + ').')
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (!valid(bytes)) throw new Error('Empreinte de l’extension Parquet inattendue.')
  await mkdir(path.dirname(extension), { recursive: true })
  await writeFile(extension, bytes)
}
