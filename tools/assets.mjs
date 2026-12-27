import { mkdir, copyFile } from 'node:fs/promises'
import path from 'node:path'
const dest = path.resolve(import.meta.dirname, '../apps/web/public/kernels')
for (const [dir, module, files] of [
  [
    'python',
    'pyodide',
    ['pyodide.mjs', 'pyodide.asm.mjs', 'pyodide.asm.wasm', 'python_stdlib.zip', 'pyodide-lock.json'],
  ],
  ['sql', 'sql.js/dist', ['sql-wasm.wasm']],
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
