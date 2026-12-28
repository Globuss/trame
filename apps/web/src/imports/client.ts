import type { ImportedTable, ImportReader, Inspection, Preview, Request, Selection } from './contract'

export class ImportClient implements ImportReader {
  private worker?: Worker
  private pending = new Map<MessagePort, (error: Error) => void>()
  private closed = false

  private request<T>(message: Request): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Cet import a été fermé.'))
    const worker = (this.worker ??= new Worker(new URL('./reader.worker.ts', import.meta.url), {
      type: 'module',
    }))
    worker.onerror = () =>
      this.dispose(new Error('Lecture interrompue. Vérifiez le format du fichier et réessayez.'))
    return new Promise<T>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel()
      this.pending.set(port1, reject)
      const release = () => {
        port1.close()
        this.pending.delete(port1)
      }
      port1.onmessage = ({ data }) => {
        release()
        if (data.error) reject(new Error(data.error))
        else resolve(data.value)
      }
      port1.onmessageerror = () => {
        release()
        reject(new Error('Le tableau est illisible.'))
      }
      try {
        worker.postMessage(message, [port2])
      } catch (error) {
        release()
        reject(error)
      }
    })
  }
  open(file: File, allowNotebook: boolean) {
    return this.request<Inspection>({ type: 'open', file, allowNotebook })
  }
  preview(selection: Selection) {
    return this.request<Preview>({ type: 'preview', selection })
  }
  collect(selection: Selection[]) {
    return this.request<ImportedTable[]>({ type: 'collect', selection })
  }
  dispose(error = new Error('Import annulé.')) {
    this.closed = true
    this.worker?.terminate()
    for (const [port, reject] of this.pending) {
      port.close()
      reject(error)
    }
    this.pending.clear()
  }
}
