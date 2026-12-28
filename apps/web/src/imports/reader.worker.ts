import type { Request } from './contract'
import { LocalReader } from './reader'

const reader = new LocalReader()
self.onmessage = async ({ data, ports }: MessageEvent<Request>) => {
  const [reply] = ports
  try {
    const value =
      data.type === 'open'
        ? await reader.open(data.file, data.allowNotebook)
        : data.type === 'preview'
          ? await reader.preview(data.selection)
          : await reader.collect(data.selection)
    reply.postMessage({ value })
  } catch (error) {
    reply.postMessage({
      error: error instanceof Error ? error.message : 'Lecture du fichier impossible.',
    })
  } finally {
    reply.close()
  }
}
