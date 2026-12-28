import type { KernelChannel } from '../application/ports'
import { maxMetadata } from '../domain/protocol'
import { failure, type PodmanChild } from './podman-cli'

interface Exchange {
  signal: AbortSignal
  resolve: (output: Buffer) => void
  reject: (error: Error) => void
  output: Buffer
  size: number
  complete: boolean
}

// Une seule ligne en transit. Après une interruption le canal est détruit,
// sinon une réponse tardive pourrait être attribuée à la cellule suivante.
export class PodmanChannel implements KernelChannel {
  private pending?: Exchange
  private closing?: Promise<void>
  private readonly stop = () => {
    // L'appelant observe aussi une éventuelle erreur de nettoyage via close().
    void this.close().catch(() => {})
  }

  constructor(
    private readonly child: PodmanChild,
    private readonly remove: () => Promise<void>,
    private readonly maxBytes: number,
  ) {
    child.once('error', this.stop)
    child.once('close', this.stop)
    child.stdin.once('error', this.stop)
    child.stdout.once('error', this.stop)
    child.stdout.once('end', this.stop)
    child.stdout.on('data', (chunk: Buffer) => this.receive(chunk))
  }

  async request(input: Buffer, signal: AbortSignal): Promise<Buffer> {
    if (this.closing || this.pending) throw failure()
    if (signal.aborted) {
      await this.close()
      throw failure()
    }
    if (
      !Buffer.isBuffer(input) ||
      !input.length ||
      input.length > maxMetadata ||
      input.includes(10) ||
      input.includes(13)
    )
      throw failure()
    return new Promise<Buffer>((resolve, reject) => {
      this.pending = {
        signal,
        resolve,
        reject,
        output: Buffer.allocUnsafe(this.maxBytes),
        size: 0,
        complete: false,
      }
      signal.addEventListener('abort', this.stop, { once: true })
      try {
        this.child.stdin.write(Buffer.concat([input, Buffer.from('\n')]))
      } catch {
        this.stop()
      }
    })
  }

  private receive(chunk: Buffer) {
    const request = this.pending
    if (this.closing || !chunk.length) return
    if (!request || request.complete) return this.stop()
    const lf = chunk.indexOf(10)
    if (lf !== -1 && lf !== chunk.length - 1) return this.stop()
    const count = lf === -1 ? chunk.length : lf
    if (request.size + count > this.maxBytes) return this.stop()
    request.size += chunk.copy(request.output, request.size, 0, count)
    if (lf === -1) return
    if (!request.size) return this.stop()
    request.complete = true
    // Refuser aussi une seconde ligne livrée dans un autre fragment du même tour.
    setImmediate(() => {
      if (this.closing || this.pending !== request) return
      this.release(request)
      request.resolve(Buffer.from(request.output.subarray(0, request.size)))
    })
  }

  private release(request: Exchange) {
    request.signal.removeEventListener('abort', this.stop)
    this.pending = undefined
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    // Mémoriser la promesse avant kill(), qui peut déclencher close immédiatement.
    this.closing = Promise.resolve()
      .then(this.remove)
      .catch(() => {
        throw failure()
      })
    const request = this.pending
    if (request) {
      this.release(request)
      const refuse = () => request.reject(failure())
      void this.closing.then(refuse, refuse)
    }
    this.child.stdin.destroy()
    this.child.stdout.destroy()
    try {
      this.child.kill('SIGKILL')
    } catch {
      // La suppression forcée du conteneur reste programmée.
    }
    return this.closing
  }
}
