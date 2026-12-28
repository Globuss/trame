import { afterEach, describe, expect, it, vi } from 'vitest'
import { ImportClient } from './client'
import type { Request } from './contract'

class TestWorker {
  static current: TestWorker
  terminate = vi.fn()
  replies: MessagePort[] = []
  onerror?: () => void
  constructor() {
    TestWorker.current = this
  }
  postMessage(_message: Request, [port]: MessagePort[]) {
    this.replies.push(port)
  }
}

afterEach(() => {
  TestWorker.current.replies.forEach((port) => port.close())
  vi.unstubAllGlobals()
})

describe('Durée de vie du lecteur local', () => {
  it('associe chaque aperçu à sa demande même si les réponses arrivent dans le désordre', async () => {
    vi.stubGlobal('Worker', TestWorker)
    const client = new ImportClient()
    const first = client.preview({ index: 0 })
    const second = client.preview({ index: 1 })
    const [a, b] = TestWorker.current.replies
    b.postMessage({ value: { rows: [['2']] } })
    a.postMessage({ value: { rows: [['1']] } })
    await expect(first).resolves.toEqual({ rows: [['1']] })
    await expect(second).resolves.toEqual({ rows: [['2']] })
    client.dispose()
  })

  it('annule les demandes en attente et ne relance pas le worker à la fermeture du dialogue', async () => {
    vi.stubGlobal('Worker', TestWorker)
    const client = new ImportClient()
    const read = client.preview({ index: 0 })
    const selection = client.collect([{ index: 0 }])
    const worker = TestWorker.current
    client.dispose()
    await expect(read).rejects.toThrow('annulé')
    await expect(selection).rejects.toThrow('annulé')
    await expect(client.preview({ index: 1 })).rejects.toThrow('fermé')
    expect(TestWorker.current).toBe(worker)
    expect(worker.terminate).toHaveBeenCalledOnce()
  })
})
