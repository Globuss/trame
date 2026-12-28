import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const prod = process.argv.includes('--production')
if (process.argv.includes('--podman') && !process.env.TRAME_RUNNERS) {
  try {
    process.env.TRAME_RUNNERS = readFileSync(
      new URL('../.runners.generated.local', import.meta.url),
      'utf8',
    )
  } catch {
    throw new Error('Préparez les images avec npm run runners:build ou définissez TRAME_RUNNERS.')
  }
}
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
