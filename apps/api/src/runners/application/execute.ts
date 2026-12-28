import { reject, RunnerError } from '../domain/errors'
import { publicProfile, type Profile, MiB } from '../domain/profiles'
import { plan, result, maxMetadata, type Attachment } from '../domain/protocol'
import type { RunnerJob, RunnerPort } from './ports'
import { Frame } from './frame'

export interface StagingPort {
  withFiles<T>(
    files: Attachment[],
    frame: Frame,
    signal: AbortSignal,
    run: (files: RunnerJob['files']) => Promise<T>,
  ): Promise<T>
}

export class Execution {
  private running = false
  private checking?: Promise<boolean>
  constructor(
    private readonly profiles: Profile[],
    private readonly runner: RunnerPort,
    private readonly staging: StagingPort,
  ) {}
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
    if (this.running) reject('busy')
    if (!Number.isSafeInteger(length) || length < 5) reject('invalid')
    if (length > maxMetadata + 4 + Math.max(...this.profiles.map((p) => p.maxFileMiB)) * MiB)
      reject('limit')
    this.running = true
    try {
      const frame = new Frame(body, signal)
      const { raw, metadata } = await frame.header()
      const { job, size, attachments, cache } = plan(raw, this.profiles)
      if (length !== metadata + size) reject('invalid')
      if (!(await this.ready())) reject('unavailable')
      signal.throwIfAborted()
      return await this.staging.withFiles(attachments, frame, signal, async (files) => {
        await frame.end()
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(job.timeoutMs)])
        try {
          const output = await this.runner.execute({ ...job, files }, deadline)
          deadline.throwIfAborted()
          return result(output, cache)
        } catch {
          return reject(deadline.aborted ? 'timeout' : 'failure')
        }
      })
    } catch (e) {
      if (e instanceof RunnerError) throw e
      return reject(signal.aborted ? 'timeout' : 'failure')
    } finally {
      this.running = false
    }
  }
}
