import { reject } from '../domain/errors'
import { maxMetadata } from '../domain/protocol'

// Un lecteur pour l'en-tête et tous les fichiers. Au plus un fragment réseau en attente.
export class Frame {
  private remaining = Buffer.alloc(0) as Buffer
  private readonly stream: AsyncIterator<Buffer>
  constructor(
    body: AsyncIterable<Buffer>,
    private readonly signal: AbortSignal,
  ) {
    this.stream = body[Symbol.asyncIterator]()
  }
  async *read(length: number) {
    while (length > 0) {
      this.signal.throwIfAborted()
      if (!this.remaining.length) {
        const { done, value } = await this.stream.next()
        if (done) reject('invalid')
        this.remaining = value
        if (!value.length) continue
      }
      const chunk = this.remaining.subarray(0, length)
      this.remaining = this.remaining.subarray(chunk.length)
      length -= chunk.length
      yield chunk
    }
  }
  private async bytes(length: number) {
    const dest = Buffer.alloc(length)
    let offset = 0
    for await (const part of this.read(length)) offset += part.copy(dest, offset)
    return dest
  }
  async header(contentLength: number, limit = maxMetadata) {
    const length = (await this.bytes(4)).readUInt32BE()
    if (!length || length > limit) reject('limit')
    if (length + 4 > contentLength) reject('invalid')
    const bytes = await this.bytes(length)
    try {
      return {
        raw: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown,
        metadata: length + 4,
      }
    } catch {
      return reject('invalid')
    }
  }
  async end() {
    if (this.remaining.length || !(await this.stream.next()).done) reject('invalid')
    this.signal.throwIfAborted()
  }
}
