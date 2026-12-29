import { formatSource } from './source'
import type { FormatRequest } from './contract'

self.onmessage = async ({ data }: MessageEvent<FormatRequest>) => {
  self.postMessage(await formatSource(data))
}
