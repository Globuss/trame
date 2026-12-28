import { reject, RunnerError } from '../domain/errors'
import { publicProfile, type Profile, MiB } from '../domain/profiles'
import { plan, result, maxMetadata, type Attachment, type FileGroup } from '../domain/protocol'
import type { RunnerJob, RunnerPort } from './ports'
import { Frame } from './frame'
import { KernelSessions } from './kernel-sessions'

export interface StagingPort {
  withFiles<T>(
    files: Attachment[],
    frame: Frame,
    signal: AbortSignal,
    run: (files: RunnerJob['files']) => Promise<T>,
    group?: FileGroup,
  ): Promise<T>
  shutdown?(): Promise<void>
}

export class Execution {
  private readonly sessions: KernelSessions
  private running = false
  private requests = 0
  private checking?: Promise<boolean>
  constructor(
    private readonly profiles: Profile[],
    private readonly runner: RunnerPort,
    private readonly staging: StagingPort,
  ) {
    this.sessions = new KernelSessions(runner)
  }
  async onModuleDestroy() {
    await Promise.all([this.sessions.shutdown(), this.staging.shutdown?.()])
  }
  private ready() {
    return (this.checking ??= this.runner
      .ready(AbortSignal.timeout(8000))
      .catch(() => false)
      .finally(() => {
        this.checking = undefined
      }))
  }
  async catalog() {
    const enabled = !!this.profiles.length
    return {
      enabled,
      available: enabled && (await this.ready()),
      profiles: this.profiles.map(publicProfile),
    }
  }
  async run(body: AsyncIterable<Buffer>, length: number, signal: AbortSignal) {
    if (!this.profiles.length) reject('unavailable')
    if (!Number.isSafeInteger(length) || length < 5) reject('invalid')
    if (length > maxMetadata + 4 + Math.max(...this.profiles.map((p) => p.maxFileMiB)) * MiB)
      reject('limit')
    // Borner les en-têtes en mémoire avant de connaître le moteur et la session.
    if (this.requests >= 8) reject('busy')
    this.requests++
    let reserved = false
    try {
      const frame = new Frame(body, signal)
      const { raw, metadata } = await frame.header(length)
      const { job, size, attachments, cache, pythonFunctions, callAliases, session, group, live } = plan(
        raw,
        this.profiles,
      )
      if (length !== metadata + size) reject('invalid')
      if (session) {
        await frame.end()
        return await this.sessions.handle(session, { ...job, files: [] }, signal)
      }
      if (group?.action === 'close') {
        await frame.end()
        return await this.staging.withFiles(
          [],
          frame,
          signal,
          async () => ({ value: null, stdout: '' }),
          group,
        )
      }
      if (this.running) reject('busy')
      reserved = true
      this.running = true
      if (live) {
        await frame.end()
        return await this.sessions.call(live, { ...job, files: [] }, callAliases, signal)
      }
      if (!(await this.ready())) reject('unavailable')
      signal.throwIfAborted()
      return await this.staging.withFiles(
        attachments,
        frame,
        signal,
        async (files) => {
          await frame.end()
          const deadline = AbortSignal.any([signal, AbortSignal.timeout(job.timeoutMs)])
          try {
            const output = await this.runner.execute({ ...job, files }, deadline)
            deadline.throwIfAborted()
            return result(output, { cache, pythonFunctions, callAliases, attachments })
          } catch {
            return reject(deadline.aborted ? 'timeout' : 'failure')
          }
        },
        group,
      )
    } catch (e) {
      if (e instanceof RunnerError) throw e
      return reject(signal.aborted ? 'timeout' : 'failure')
    } finally {
      if (reserved) this.running = false
      this.requests--
    }
  }
}
