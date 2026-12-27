import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const prod = process.argv.includes('--production')
if (!prod) await import('./assets.mjs')
const children = []
let stopping = false
function shutdown(code) {
  if (stopping) return
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  process.exitCode = code
}
function start(...args) {
  const child = spawn(process.execPath, args, {
    cwd: resolve(import.meta.dirname, '..'),
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: prod ? 'production' : 'development' },
  })
  children.push(child)
  child.once('exit', (code) => shutdown(code ?? 1))
  child.once('error', () => shutdown(1))
}
if (prod) start('dist/apps/api/main.js')
else {
  start(
    'node_modules/tsx/dist/cli.mjs',
    'watch',
    '--tsconfig',
    'apps/api/tsconfig.json',
    'apps/api/src/main.ts',
  )
  start('node_modules/vite/bin/vite.js', '--config', 'apps/web/vite.config.mts')
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => shutdown(0))
