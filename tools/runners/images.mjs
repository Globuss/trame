import { execFileSync } from 'node:child_process'
import { copyFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')

// Partager les modules Python nécessaires sans exposer la racine du dépôt à Podman.
function withContext(kind, build) {
  const source = resolve(root, 'runners', kind)
  if (kind === 'rust') return build(source)
  const context = mkdtempSync(resolve(tmpdir(), 'trame-build-'))
  try {
    cpSync(source, context, { recursive: true })
    if (kind !== 'lake')
      copyFileSync(resolve(root, 'libs/kernels/src/standalone.py'), resolve(context, 'standalone.py'))
    if (kind === 'jupyter')
      copyFileSync(resolve(root, 'libs/kernels/src/live.py'), resolve(context, 'live.py'))
    if (kind === 'jupyter' || kind === 'lake')
      copyFileSync(resolve(root, 'runners/python/tables.py'), resolve(context, 'tables.py'))
    return build(context)
  } finally {
    rmSync(context, { recursive: true, force: true })
  }
}

export function localConnection() {
  if (!process.getuid?.()) throw new Error('Un compte non privilégié est nécessaire.')
  if (process.platform === 'linux') return ['--remote=false']
  if (process.platform !== 'darwin') throw new Error('Linux ou macOS requis.')
  const socket = execFileSync(
    'podman',
    ['machine', 'inspect', 'trame-runner', '--format', '{{.ConnectionInfo.PodmanSocket.Path}}'],
    { encoding: 'utf8' },
  ).trim()
  if (!/^\/[a-zA-Z0-9_./-]+\.sock$/.test(socket) || resolve(socket) !== socket)
    throw new Error('Socket Podman invalide.')
  return ['--url=unix://' + socket]
}

function builder(noPull) {
  const connection = localConnection()
  const run = (args, verbose = false) =>
    execFileSync('podman', [...connection, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', verbose ? 'inherit' : 'pipe', 'inherit'],
    })?.trim()
  if (run(['info', '--format', '{{.Host.Security.Rootless}}']) !== 'true')
    throw new Error('Podman rootless est nécessaire.')
  return function image(kind, target) {
    const tag = 'localhost/trame-' + kind + (target ? '-' + target : '') + ':dev'
    withContext(kind, (context) =>
      run(
        [
          'build',
          ...(target ? ['--layers', '--target', target] : kind === 'lake' ? ['--layers'] : []),
          '--pull=' + (noPull ? 'never' : 'missing'),
          '--http-proxy=false',
          '-t',
          tag,
          context,
        ],
        true,
      ),
    )
    const id = run(['image', 'inspect', tag, '--format', '{{.Id}}']).replace(/^sha256:/, '')
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Image non identifiée.')
    return 'sha256:' + id
  }
}

export function buildLakeImage() {
  return builder(false)('lake')
}

export function buildAnalysisProfile({ noPull = false, rust = true } = {}) {
  const image = builder(noPull)
  const python = image('python')
  const javascript = image('node')
  return {
    id: 'analyse',
    label: 'Analyse',
    csvFiles: true,
    materializeViews: true,
    pythonFunctions: true,
    ...(rust && { rustFunctions: true }),
    images: {
      python,
      sql: python,
      duckdb: python,
      javascript,
      typescript: javascript,
      ...(rust && { rust: image('rust') }),
    },
    cpus: 1,
    memoryMiB: 768,
    timeoutMs: 30000,
    maxFileMiB: 32768,
  }
}

export function buildJupyterProfile(native, noPull = false) {
  const image = builder(noPull)
  return {
    ...native,
    id: 'jupyter',
    label: 'Jupyter',
    images: { ...native.images, python: image('jupyter', 'python'), r: image('jupyter', 'r') },
    jupyter: ['python', 'r'],
    pythonSessionFunctions: true,
    reuseParquet: true,
  }
}
