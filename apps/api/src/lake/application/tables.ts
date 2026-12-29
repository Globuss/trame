import {
  type LakeCommand,
  type LakeResult,
  MAX_LAKE_HEADER,
  MAX_LAKE_FILE,
} from '@trame/execution-contract'
import type { StagingPort } from '../../runners/application/execute'
import { Frame } from '../../runners/application/frame'
import type { Attachment } from '../../runners/domain/protocol'
import { RunnerError, reject } from '../../runners/domain/errors'
import { parseRequest } from '../domain/protocol'

export interface TableStorage {
  run(
    id: string,
    command: LakeCommand,
    source: string | undefined,
    signal: AbortSignal,
  ): Promise<LakeResult>
  remove(id: string, signal: AbortSignal): Promise<void>
}

export class VersionedTables {
  private busy = false
  constructor(
    private readonly staging: StagingPort,
    private readonly store?: TableStorage,
  ) {}
  get enabled() {
    return !!this.store
  }
  async run(body: AsyncIterable<Buffer>, length: number, signal: AbortSignal) {
    const store = this.store
    if (!store) reject('unavailable')
    if (!Number.isSafeInteger(length) || length < 5) reject('invalid')
    if (length > MAX_LAKE_FILE + MAX_LAKE_HEADER + 4) reject('limit')
    if (this.busy) reject('busy')
    this.busy = true
    try {
      const frame = new Frame(body, signal)
      const { raw, metadata } = await frame.header(length, MAX_LAKE_HEADER)
      const size = length - metadata
      const { id, ...command } = parseRequest(raw, size)
      if (command.action === 'remove') {
        await frame.end()
        await store.remove(id, signal)
        return { removed: true }
      }
      const items: Attachment[] =
        command.action === 'import'
          ? [{ name: 'source', size, format: command.format === 'parquet' ? undefined : command.format }]
          : []
      return await this.staging.withFiles(items, frame, signal, async (files) => {
        await frame.end()
        return store.run(id, command, files[0]?.path, signal)
      })
    } catch (error) {
      if (error instanceof RunnerError) throw error
      return reject(signal.aborted ? 'timeout' : 'failure')
    } finally {
      this.busy = false
    }
  }
}
