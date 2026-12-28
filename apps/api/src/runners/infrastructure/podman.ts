import { randomUUID } from 'node:crypto'
import { basename, dirname, normalize } from 'node:path/posix'
import type { RunnerJob, RunnerPort } from '../application/ports'
import { MiB } from '../domain/profiles'
import { maxFiles, maxMetadata } from '../domain/protocol'
import { failure, localHost, podmanCommand, type PodmanHost } from './podman-cli'

const stdoutLimit = Math.floor(2.2 * MiB)

function checkedJob(job: RunnerJob): RunnerJob {
  if (
    typeof job.image !== 'string' ||
    !/^sha256:[a-f0-9]{64}$/.test(job.image) ||
    !Buffer.isBuffer(job.stdin) ||
    !job.stdin.length ||
    job.stdin.length > maxMetadata ||
    !Number.isInteger(job.memoryMiB) ||
    job.memoryMiB < 32 ||
    job.memoryMiB > 16384 ||
    !Number.isFinite(job.cpus) ||
    job.cpus < 0.1 ||
    job.cpus > 16 ||
    !Number.isInteger(job.timeoutMs) ||
    job.timeoutMs < 1 ||
    job.timeoutMs > 300_000 ||
    !Array.isArray(job.files) ||
    job.files.length > maxFiles
  )
    throw failure()
  // Ne plus relire les arguments CLI de l'appelant après le premier await.
  return { ...job, files: job.files.map(({ name, path }) => ({ name, path })) }
}

async function volumeArgs(host: PodmanHost, files: RunnerJob['files']): Promise<string[]> {
  if (!files.length) return []
  const base = (host.platform === 'darwin' ? '/private/tmp/' : '/tmp/') + 'trame-podman-' + host.uid
  const directory = dirname(files[0].path)
  if (dirname(directory) !== base || !/^trame-run-[a-zA-Z0-9]{6}$/.test(basename(directory)))
    throw failure()
  // lstat à chaque niveau, depuis la racine temporaire déterminée par le serveur.
  for (const folder of [base, directory]) {
    const stat = await host.stat(folder)
    if (!stat.isDirectory() || stat.uid !== host.uid || (stat.mode & 0o7777) !== 0o700) throw failure()
  }
  const names = new Set<string>()
  const paths = new Set<string>()
  const args: string[] = []
  for (const { name, path } of files) {
    if (
      typeof name !== 'string' ||
      !/^[a-z][a-z0-9_]{0,63}$/.test(name) ||
      names.has(name) ||
      paths.has(path) ||
      dirname(path) !== directory ||
      !/^[0-7]\.parquet$/.test(basename(path)) ||
      normalize(path) !== path
    )
      throw failure()
    const file = await host.stat(path)
    if (!file.isFile() || file.uid !== host.uid || file.nlink !== 1 || (file.mode & 0o7777) !== 0o600)
      throw failure()
    names.add(name)
    paths.add(path)
    args.push('--volume=' + path + ':/inputs/' + name + '.parquet:ro,nodev,nosuid,noexec')
  }
  return args
}

async function runtime(host: PodmanHost, signal: AbortSignal) {
  if (!host.uid || (host.platform !== 'linux' && host.platform !== 'darwin')) throw failure()
  const connection = ['--remote=false']
  if (host.platform === 'darwin') {
    // Ne jamais prendre la connexion Podman distante par défaut de l'utilisateur.
    const socket = (
      await podmanCommand(
        host,
        ['machine', 'inspect', 'trame-runner', '--format', '{{.ConnectionInfo.PodmanSocket.Path}}'],
        signal,
        4096,
      )
    )
      .toString()
      .trim()
    if (!/^\/[a-zA-Z0-9_./-]+\.sock$/.test(socket) || normalize(socket) !== socket) throw failure()
    const stat = await host.stat(socket)
    if (!stat.isSocket() || stat.uid !== host.uid) throw failure()
    connection[0] = '--url=unix://' + socket
  }
  const info = await podmanCommand(host, [...connection, 'info', '--format=json'], signal, 256 * 1024)
  const { host: linux } = JSON.parse(info.toString())
  const security = linux?.security
  if (
    linux?.os !== 'linux' ||
    (host.platform === 'linux' && linux.serviceIsRemote !== false) ||
    security?.rootless !== true ||
    security.seccompEnabled !== true ||
    typeof security.seccompProfilePath !== 'string' ||
    !/^\/[\w./-]+\.json$/.test(security.seccompProfilePath) ||
    linux.cgroupVersion !== 'v2' ||
    !Array.isArray(linux.cgroupControllers) ||
    !['cpu', 'memory', 'pids'].every((name) => linux.cgroupControllers.includes(name))
  )
    throw failure()
  if (host.platform === 'linux') {
    const profile = await host.stat(security.seccompProfilePath)
    if (!profile.isFile() || profile.uid !== 0 || profile.mode & 0o022 || !(profile.mode & 0o004))
      throw failure()
  }
  return connection
}

function createArgs(job: RunnerJob, name: string, volumes: string[]) {
  return [
    'create',
    '--name=' + name,
    '--pull=never',
    '--interactive',
    '--rm',
    '--network=none',
    '--no-hosts',
    '--http-proxy=false',
    '--unsetenv-all',
    '--log-driver=none',
    '--no-healthcheck',
    '--restart=no',
    '--systemd=false',
    '--read-only',
    '--read-only-tmpfs=false',
    '--image-volume=ignore',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777,notmpcopyup',
    '--privileged=false',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--userns=keep-id:uid=10001,gid=10001',
    '--user=10001:10001',
    '--passwd=false',
    '--pid=private',
    '--ipc=private',
    '--uts=private',
    '--cgroupns=private',
    '--cgroups=enabled',
    '--memory=' + job.memoryMiB + 'm',
    '--cpus=' + job.cpus,
    '--pids-limit=64',
    '--ulimit=core=0:0',
    '--ulimit=nofile=256:256',
    // Le signal du serveur fixe la limite précise. Le garde-fou de conmon
    // compte en secondes entières et reste actif si le serveur disparaît.
    // Décaler ce second arrêt évite de confondre un délai avec un échec CLI.
    '--timeout=' + (Math.ceil(job.timeoutMs / 1000) + 1),
    '--stop-timeout=0',
    ...volumes,
    job.image,
  ]
}

export class Podman implements RunnerPort {
  constructor(private readonly host: PodmanHost = localHost) {}

  async ready(signal: AbortSignal): Promise<boolean> {
    try {
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(8_000)])
      await runtime(this.host, deadline)
      return !deadline.aborted
    } catch {
      return false
    }
  }

  async execute(request: RunnerJob, signal: AbortSignal): Promise<Buffer> {
    try {
      const job = checkedJob(request)
      const deadline = AbortSignal.any([signal, AbortSignal.timeout(job.timeoutMs)])
      // Vérifier de nouveau la cible à chaque exécution, indépendamment de ready().
      const connection = await runtime(this.host, deadline)
      const volumes = await volumeArgs(this.host, job.files)
      if (deadline.aborted) throw failure()
      const name = 'trame-run-' + randomUUID()
      const args = createArgs(job, name, volumes)
      let target = name
      let result: Buffer
      try {
        const created = await podmanCommand(this.host, [...connection, ...args], deadline, 256)
        const id = created.toString().trim()
        if (!/^[a-f0-9]{64}$/.test(id)) throw failure()
        target = id
        result = await podmanCommand(
          this.host,
          [...connection, 'start', '--attach', '--interactive', '--detach-keys=', id],
          deadline,
          stdoutLimit,
          job.stdin,
        )
      } finally {
        // Le signal du calcul est souvent déjà annulé. --ignore tolère la
        // suppression automatique de --rm et le nom couvre la création interrompue.
        const remove = () =>
          podmanCommand(
            this.host,
            [...connection, 'rm', '--force', '--ignore', '--time=0', target],
            AbortSignal.timeout(3_000),
            4096,
          )
        await remove().catch(remove)
      }
      if (deadline.aborted || !result.length) throw failure()
      return result
    } catch {
      throw failure()
    }
  }
}
