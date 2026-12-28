import { spawn } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import type { Readable, Writable } from 'node:stream'

export interface PodmanChild {
  stdin: Writable
  stdout: Readable
  once(event: 'error', callback: (error: Error) => void): unknown
  once(event: 'close', callback: (code: number | null) => void): unknown
  kill(signal: 'SIGKILL'): boolean
}

export interface PodmanHost {
  platform: NodeJS.Platform
  uid: number | undefined
  stat(
    path: string,
  ): Promise<Pick<Stats, 'isFile' | 'isDirectory' | 'isSocket' | 'mode' | 'uid' | 'nlink'>>
  launch(args: string[], env: NodeJS.ProcessEnv): PodmanChild
}

export const localHost: PodmanHost = {
  platform: process.platform,
  uid: process.getuid?.(),
  stat: (path) => lstat(path),
  launch: (args, env) =>
    spawn('podman', args, {
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'ignore'],
    }),
}

// Uniquement les paramètres nécessaires au client local. Les URL de connexion,
// les options Podman, les proxys et les secrets du serveur ne sont jamais repris.
function clientEnvironment() {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'XDG_RUNTIME_DIR',
    'XDG_DATA_HOME',
    'XDG_CONFIG_HOME',
    'DBUS_SESSION_BUS_ADDRESS',
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key]
  }
  return env
}

export function launchClient(host: PodmanHost, args: string[]) {
  return host.launch(args, clientEnvironment())
}

export function failure() {
  // Les erreurs du client et le contenu du conteneur peuvent contenir du code ou des données.
  return new Error('Échec de l’exécution locale isolée.')
}

export async function podmanCommand(
  host: PodmanHost,
  args: string[],
  signal: AbortSignal,
  maxBytes: number,
  input?: Buffer,
): Promise<Buffer> {
  if (signal.aborted) throw failure()
  const output = Buffer.alloc(maxBytes)
  const child = launchClient(host, args)
  return new Promise<Buffer>((resolve, reject) => {
    let count = 0
    let stopped = false
    let finished = false
    let guard: NodeJS.Timeout | undefined

    function finish(code: number | null) {
      if (finished) return
      finished = true
      clearTimeout(guard)
      signal.removeEventListener('abort', stop)
      if (stopped || signal.aborted || code !== 0) reject(failure())
      else resolve(output.subarray(0, count))
    }

    function stop() {
      if (stopped || finished) return
      stopped = true
      // Attendre la fin du client avant le nettoyage par nom. Une CLI bloquée
      // ne doit pas non plus empêcher la suppression forcée du conteneur.
      guard = setTimeout(() => finish(null), 500)
      child.stdin.destroy()
      child.stdout.destroy()
      try {
        child.kill('SIGKILL')
      } catch {
        finish(null)
      }
    }

    child.once('error', stop)
    child.once('close', finish)
    child.stdin.once('error', stop)
    child.stdout.once('error', stop)
    child.stdout.on('data', (chunk: Buffer) => {
      if (stopped || finished) return
      if (count + chunk.length > maxBytes) return stop()
      count += chunk.copy(output, count)
    })
    signal.addEventListener('abort', stop, { once: true })
    if (signal.aborted) return stop()
    // Aucun pseudo-terminal. Le document reste sur stdin et n'apparaît pas dans argv.
    child.stdin.end(input)
  })
}
