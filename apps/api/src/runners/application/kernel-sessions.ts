import {
  KERNEL_IDLE_MS,
  KERNEL_LIFETIME_MS,
  type KernelLanguage,
  type KernelSessionRequest,
} from '@trame/execution-contract'
import { reject, RunnerError } from '../domain/errors'
import type { PythonSession } from '../domain/python-bindings'
import { runWithPython } from './python-calls'
import { result } from '../domain/protocol'
import type { KernelChannel, RunnerJob, RunnerPort } from './ports'

type Request = KernelSessionRequest & {
  version: string
  language: KernelLanguage
  pythonFunctions?: true
}
type Session = {
  version: string
  language: KernelLanguage
  stop: AbortController
  lifetime: NodeJS.Timeout
  idle?: NodeJS.Timeout
  channel?: KernelChannel
  busy: boolean
}

// Une session appartient à un seul profil, un seul moteur et un seul détenteur de
// l'identifiant aléatoire. Le conteneur ne reçoit jamais cet identifiant.
export class KernelSessions {
  private readonly active = new Map<string, Session>()
  private stopped = false

  constructor(private readonly runner: RunnerPort) {}

  private reserve({ id, language, version }: Request) {
    if (this.active.size >= 4) reject('busy')
    const entry: Session = {
      language,
      version,
      busy: false,
      stop: new AbortController(),
      lifetime: setTimeout(() => void this.drop(id, entry), KERNEL_LIFETIME_MS).unref(),
    }
    this.active.set(id, entry)
    return entry
  }

  private async drop(id: string, entry: Session) {
    if (this.active.get(id) !== entry) return
    this.active.delete(id)
    clearTimeout(entry.idle)
    clearTimeout(entry.lifetime)
    entry.stop.abort()
    await entry.channel?.close().catch(() => undefined)
  }

  async shutdown() {
    this.stopped = true
    await Promise.all([...this.active].map(([id, entry]) => this.drop(id, entry)))
  }

  async handle(request: Request, job: RunnerJob, signal: AbortSignal) {
    const { action } = request
    return this.withChannel(request, job, signal, async (channel, deadline) => {
      const bytes = await channel.request(job.stdin, deadline)
      deadline.throwIfAborted()
      const response = result(bytes, { pythonFunctions: request.pythonFunctions })
      if (!('error' in response)) {
        const { value } = response
        if (action === 'inspect' && typeof value !== 'string') reject('failure')
        if (
          action === 'complete' &&
          (!Array.isArray(value) ||
            value.length > 512 ||
            value.some((label) => typeof label !== 'string' || label.length > 512))
        )
          reject('failure')
      }
      return response
    })
  }

  async call(live: PythonSession, job: RunnerJob, aliases: ReadonlySet<string>, signal: AbortSignal) {
    const { id, version, targets } = live
    return this.withChannel(
      { id, version, action: 'run', language: 'python' },
      job,
      signal,
      async (python, deadline) => {
        if (!this.runner.open) reject('unavailable')
        const caller = await this.runner.open(job, deadline, 'caller')
        return runWithPython(caller, python, job.stdin, targets, aliases, deadline)
      },
    )
  }

  // Réserver le kernel pour toute la cellule, y compris entre deux appels JS.
  private async withChannel(
    request: Request,
    job: RunnerJob,
    signal: AbortSignal,
    exchange: (channel: KernelChannel, deadline: AbortSignal) => Promise<ReturnType<typeof result>>,
  ) {
    if (this.stopped || !this.runner.open) reject('unavailable')
    const { id, version, language, action } = request
    const current = this.active.get(id)
    if (current && (version !== current.version || language !== current.language)) reject('expired')
    if (action === 'close') {
      if (current) await this.drop(id, current)
      return { value: null, stdout: '' }
    }
    if (action === 'open' && current) reject('conflict')
    if (action !== 'open' && !current) reject('expired')
    if (current?.busy) reject('busy')
    const session = current ?? this.reserve(request)
    session.busy = true
    clearTimeout(session.idle)
    const timeout = AbortSignal.timeout(job.timeoutMs)
    const deadline = AbortSignal.any([timeout, signal, session.stop.signal])
    try {
      if (!session.channel) {
        const channel = await this.runner.open(job, deadline)
        if (deadline.aborted) {
          await channel.close()
          deadline.throwIfAborted()
        }
        session.channel = channel
      }
      const response = await exchange(session.channel, deadline)
      deadline.throwIfAborted()
      session.idle = setTimeout(() => void this.drop(id, session), KERNEL_IDLE_MS).unref()
      return response
    } catch (error) {
      const expired = session.stop.signal.aborted
      await this.drop(id, session)
      if (error instanceof RunnerError) throw error
      return reject(expired ? 'expired' : timeout.aborted || signal.aborted ? 'timeout' : 'failure')
    } finally {
      session.busy = false
    }
  }
}
