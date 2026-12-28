import { MiB } from '../../execution-contract/src'
import type { Cell } from './types'

export const MAX_IMAGE_BYTES = 2 * MiB
const maxEncoded = 4 * Math.ceil(MAX_IMAGE_BYTES / 3)
const invalid = 'Image illisible. Choisissez un fichier PNG, JPEG ou WebP.'
const sizes = new WeakMap<object, number>()

function jpegSize(bytes: DataView) {
  if (bytes.getUint16(0) !== 0xffd8) throw new Error(invalid)
  let at = 2
  while (at + 8 < bytes.byteLength && bytes.getUint8(at) === 0xff) {
    const marker = bytes.getUint8(at + 1)
    if (marker === 0xff) {
      at++
      continue
    }
    const size = bytes.getUint16(at + 2)
    if (size < 2 || at + 2 + size > bytes.byteLength || marker === 0xda) break
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return [bytes.getUint16(at + 7), bytes.getUint16(at + 5)]
    at += 2 + size
  }
  throw new Error(invalid)
}

// Lire les dimensions avant de laisser le navigateur décompresser les pixels.
export function checkImage(bytes: DataView, mime: string) {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('Cette image dépasse 2 Mio.')
  if (bytes.byteLength < 30) throw new Error(invalid)
  const word = (at: number) => bytes.getUint32(at)
  let width = 0,
    height = 0
  if (
    mime === 'image/png' &&
    word(0) === 0x89504e47 &&
    word(4) === 0x0d0a1a0a &&
    word(12) === 0x49484452
  ) {
    width = word(16)
    height = word(20)
  } else if (mime === 'image/jpeg') {
    ;[width, height] = jpegSize(bytes)
  } else if (mime === 'image/webp' && word(0) === 0x52494646 && word(8) === 0x57454250) {
    switch (word(12)) {
      case 0x56503858: // VP8X
        width = (bytes.getUint32(24, true) & 0xffffff) + 1
        height = (bytes.getUint32(26, true) >>> 8) + 1
        break
      case 0x5650384c: // VP8L
        width = (bytes.getUint32(21, true) & 0x3fff) + 1
        height = ((bytes.getUint32(21, true) >>> 14) & 0x3fff) + 1
        break
      case 0x56503820: // VP8
        width = bytes.getUint16(26, true) & 0x3fff
        height = bytes.getUint16(28, true) & 0x3fff
    }
  }
  if (!width || !height) throw new Error(invalid)
  if (width > 16384 || height > 16384 || width * height > 16_777_216)
    throw new Error('Image trop grande. Réduisez-la à 16 mégapixels maximum.')
}

export function imageMime(name: string) {
  if (!/^[a-z0-9_-][a-z0-9_.-]{0,127}\.(png|jpe?g|webp)$/i.test(name)) return
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return 'image/' + (extension === 'jpg' ? 'jpeg' : extension)
}

export function validateImage(name: string, value: unknown): asserts value is string {
  const mime = imageMime(name)
  const prefix = 'data:' + mime + ';base64,'
  if (!mime || typeof value !== 'string' || !value.startsWith(prefix)) throw new Error(invalid)
  if (value.length > prefix.length + maxEncoded) throw new Error('Cette image dépasse 2 Mio.')
  const data = value.slice(prefix.length)
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error(invalid)
  const raw = atob(data)
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i)
  checkImage(new DataView(bytes.buffer), mime)
}

export function imageReferences(source: string) {
  const keys = new Set<string>()
  for (const match of source.matchAll(/attachment:([a-z0-9_.-]{1,134})(?=[\s)>]|$)/gi))
    keys.add(match[1])
  return keys
}

// Seules les références courtes restent dans le Markdown. Réutiliser la liste
// validée et figée évite de relire les images à chaque frappe dans la note.
export function readImages(value: unknown, type: string, source: string): Cell['images'] {
  if (value === undefined) return
  if (type !== 'markdown' || !value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Seules les notes acceptent des images intégrées.')
  const entries = Object.entries(value)
  if (entries.length > 32) throw new Error('Une note accepte au maximum 32 images.')
  const refs = imageReferences(source)
  const trusted = sizes.has(value)
  if (trusted && entries.every(([name]) => refs.has(name))) return value as Cell['images']
  const images: Record<string, string> = {}
  for (const [name, data] of entries) {
    if (!refs.has(name)) continue
    if (!trusted) validateImage(name, data)
    images[name] = data
  }
  if (!Object.keys(images).length) return
  Object.freeze(images)
  // Les clés et les URL acceptées sont en ASCII sans échappement JSON.
  sizes.set(images, ',"images":'.length + JSON.stringify(images).length)
  return images
}

export function imageFieldBytes(images: NonNullable<Cell['images']>) {
  return sizes.get(images)!
}
