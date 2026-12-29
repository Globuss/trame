import { isTableTransfer } from '@trame/execution-contract'
import { reject, RunnerError } from '../domain/errors'
import { publicProfile, type Profile, MiB } from '../domain/profiles'
import { plan, result, maxMetadata, type Attachment, type FileGroup } from '../domain/protocol'
import { readExportReceipt } from '../domain/table-result'
import type { LakeProjectionPort, RunnerJob, RunnerPort } from './ports'
import { Frame } from './frame'
import { KernelSessions } from './kernel-sessions'

export interface StagingPort {
  withRelation?<T>(
    name: string,
    maxBytes: number,
    signal: AbortSignal,
    produce: (output: NonNullable<RunnerJob['output']>) => Promise<void>,
    consume: (files: RunnerJob['files'], bytes: number) => Promise<T>,
  ): Promise<T>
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
    private readonly lake?: LakeProjectionPort,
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
  private async compute(
    request: ReturnType<typeof plan>,
    files: RunnerJob['files'],
    signal: AbortSignal,
  ) {
    const { job, relation } = request
    // Un délai commun, y compris pour le second conteneur. Ne pas lancer le
    // consommateur si le producteur a échoué ou si le client a annulé.
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(job.timeoutMs)])
    const consume = async (mounts: RunnerJob['files']) => {
      deadline.throwIfAborted()
      const output = await this.runner.execute({ ...job, files: mounts }, deadline)
      deadline.throwIfAborted()
      return result(output, relation ? { pythonFunctions: request.pythonFunctions } : request)
    }
    try {
      if (!relation) return await consume(files)
      if (!this.staging.withRelation) reject('unavailable')
      let receipt: ReturnType<typeof readExportReceipt>
      return await this.staging.withRelation(
        relation.name,
        relation.maxBytes,
        deadline,
        async (output) => {
          try {
            if (relation.lake) {
              if (!this.lake) reject('lake')
              const { memoryMiB, cpus, timeoutMs } = job
              const bytes = await this.lake.project(
                relation.lake,
                { output, memoryMiB, cpus, timeoutMs },
                deadline,
              )
              receipt = readExportReceipt(bytes, relation.lake)
              return
            }
            const bytes = await this.runner.execute({ ...relation.job, files, output }, deadline)
            receipt = readExportReceipt(bytes)
          } catch (error) {
            if (error instanceof RunnerError && (error.problem === 'busy' || error.problem === 'lake'))
              throw error
            // Le diagnostic SQL peut contenir des valeurs privées des sources.
            reject('relation')
          }
        },
        async (mounts, bytes) => {
          // Le nom vient du plan et la taille du fichier contrôlé par le serveur.
          const transfer = receipt && { name: relation.name, ...receipt, bytes }
          if (transfer && !isTableTransfer(transfer)) reject('relation')
          const response = await consume(mounts)
          return transfer && !('error' in response) ? { ...response, transfer } : response
        },
      )
    } catch (error) {
      if (deadline.aborted) reject('timeout')
      if (error instanceof RunnerError) throw error
      return reject('failure')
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
      const request = plan(raw, this.profiles)
      const { job, size, attachments, callAliases, session, group, live } = request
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
          return this.compute(request, files, signal)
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
