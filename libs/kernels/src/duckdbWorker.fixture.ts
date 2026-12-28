import { Worker as Thread } from 'node:worker_threads'

export class DuckWorker extends EventTarget {
  readonly thread: Thread
  constructor(path: string) {
    super()
    if (path !== '/kernels/duckdb/duckdb-browser-eh.worker.js')
      throw new Error('Worker DuckDB inattendu.')
    this.thread = new Thread(new URL('./duckdb-node.fixture.cjs', import.meta.url), {
      stderr: true,
      stdout: true,
    })
    // Le worker logue aussi chaque erreur SQL volontairement provoquée par les tests.
    this.thread.stderr.resume()
    this.thread.stdout.resume()
    this.thread.on('message', (data) => this.dispatchEvent(new MessageEvent('message', { data })))
    this.thread.on('error', (error) => this.dispatchEvent(Object.assign(new Event('error'), { error })))
  }
  postMessage(data: unknown, transfer: ArrayBuffer[]) {
    this.thread.postMessage(data, transfer)
  }
  terminate() {
    return this.thread.terminate()
  }
}
