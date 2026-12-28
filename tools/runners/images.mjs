import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')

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

export function buildAnalysisProfile({ noPull = false, rust = true } = {}) {
  const connection = localConnection()
  const run = (args, verbose = false) =>
    execFileSync('podman', [...connection, ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', verbose ? 'inherit' : 'pipe', 'inherit'],
    })?.trim()
  if (run(['info', '--format', '{{.Host.Security.Rootless}}']) !== 'true')
    throw new Error('Podman rootless est nécessaire.')
  function image(kind) {
    const tag = 'localhost/trame-' + kind + ':dev'
    run(
      [
        'build',
        '--pull=' + (noPull ? 'never' : 'missing'),
        '--http-proxy=false',
        '-t',
        tag,
        'runners/' + kind,
      ],
      true,
    )
    const id = run(['image', 'inspect', tag, '--format', '{{.Id}}']).replace(/^sha256:/, '')
    if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('Image non identifiée.')
    return 'sha256:' + id
  }
  const python = image('python')
  const javascript = image('node')
  return {
    id: 'analyse',
    label: 'Analyse',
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
