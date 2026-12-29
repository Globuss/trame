import { createHash } from 'node:crypto'
import { isSessionId, type LakeCommand } from '@trame/execution-contract'
import { isLoopbackHost } from '../../loopback'
import { reject, RunnerError } from '../../runners/domain/errors'
import type { ProjectionTarget } from '../../runners/application/ports'
import { Podman, runtime } from '../../runners/infrastructure/podman'
import { localHost, podmanCommand, type PodmanHost } from '../../runners/infrastructure/podman-cli'
import type { SnapshotRead, TableStorage } from '../application/tables'
import { lakeResult } from '../domain/protocol'

const limits = { memoryMiB: 768, cpus: 1, timeoutMs: 180_000 }

export function tableStorage(env: NodeJS.ProcessEnv) {
  const image = env.TRAME_LAKE_IMAGE
  if (!image) return
  if (!/^sha256:[a-f0-9]{64}$/.test(image) || (env.HOST && !isLoopbackHost(env.HOST)))
    throw new Error('Vérifiez TRAME_LAKE_IMAGE et HOST. DuckLake nécessite une écoute locale.')
  return new DuckLake(image)
}

function name(id: string) {
  if (!isSessionId(id)) reject('invalid')
  // La clé de l'onglet n'apparaît ni dans les arguments système ni dans les volumes.
  return 'trame-lake-' + createHash('sha256').update(id).digest('hex')
}

export class DuckLake implements TableStorage {
  private readonly podman: Podman
  constructor(
    private readonly image: string,
    private readonly host: PodmanHost = localHost,
  ) {
    this.podman = new Podman(host)
  }

  private async volume(id: string, action: 'create' | 'inspect' | 'rm', signal: AbortSignal) {
    const volume = name(id)
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(15_000)])
    const connection = await runtime(this.host, timeout)
    const run = (...args: string[]) =>
      podmanCommand(this.host, [...connection, 'volume', ...args], timeout, 4096)
    if (action === 'create') {
      await run('create', '--label=io.trame.storage=ducklake', volume)
    } else {
      const found = await run(
        'ls',
        '--filter',
        'label=io.trame.storage=ducklake',
        '--filter',
        'name=^' + volume + '$',
        '--format={{.Name}}',
      )
      if (found.toString().trim() === volume) {
        if (action === 'rm') await run('rm', volume)
      } else if (action === 'inspect') reject('expired')
    }
    return volume
  }

  async remove(id: string, signal: AbortSignal) {
    await this.volume(id, 'rm', signal)
  }

  async project(id: string, read: SnapshotRead, target: ProjectionTarget, signal: AbortSignal) {
    const volume = await this.volume(id, 'inspect', signal)
    const { version, sql, alias } = read
    return this.podman.executeLake(
      {
        image: this.image,
        memoryMiB: Math.min(limits.memoryMiB, target.memoryMiB),
        cpus: Math.min(limits.cpus, target.cpus),
        timeoutMs: Math.min(limits.timeoutMs, target.timeoutMs),
        stdin: Buffer.from(
          JSON.stringify({ action: 'read', version, sql, alias, exportRelation: true }),
        ),
        files: [],
        output: target.output,
      },
      signal,
      { volume, readOnly: true },
    )
  }

  async run(id: string, command: LakeCommand, source: string | undefined, signal: AbortSignal) {
    const creating = command.action === 'import'
    if (creating !== Boolean(source)) reject('invalid')
    // Un échec de création (volume déjà présent) n'autorise jamais sa suppression.
    const volume = await this.volume(id, creating ? 'create' : 'inspect', signal)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(limits.timeoutMs)])
    try {
      const bytes = await this.podman.executeLake(
        {
          image: this.image,
          ...limits,
          stdin: Buffer.from(JSON.stringify(command)),
          files: source ? [{ path: source, name: 'source' }] : [],
        },
        deadline,
        { volume, readOnly: command.action === 'read' },
      )
      return lakeResult(bytes, command)
    } catch (error) {
      if (creating) await this.remove(id, AbortSignal.timeout(15_000))
      if (error instanceof RunnerError) throw error
      return reject(deadline.aborted ? 'timeout' : 'failure')
    }
  }
}
