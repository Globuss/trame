import { checkImage, imageMime, MAX_IMAGE_BYTES, imageReferences, validateImage } from '@trame/domain'

export const noteImageAccept = '.png,.jpg,.jpeg,.webp'
const extensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
])

function media(file: File) {
  const suffix = file.name.split('.').at(-1)?.toLowerCase()
  return extensions.has(file.type) ? file.type : imageMime('image.' + suffix)
}

export function isNoteImage(file: File): boolean {
  return !!media(file)
}

function imageUrl(blob: Blob, data: ArrayBuffer) {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('Lecture de l’image impossible.'))
      reader.readAsDataURL(blob)
    })
  }
  const bytes = new Uint8Array(data)
  const parts: string[] = []
  for (let at = 0; at < bytes.length; at += 24576)
    parts.push(btoa(String.fromCharCode(...bytes.subarray(at, at + 24576))))
  return 'data:' + blob.type + ';base64,' + parts.join('')
}

export async function readNoteImage(file: File) {
  const mime = media(file)
  if (!mime) throw new Error('Choisissez une image PNG, JPEG ou WebP.')
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Cette image dépasse 2 Mio.')
  const data = await file.arrayBuffer()
  checkImage(new DataView(data), mime)
  const blob = new Blob([data], { type: mime })
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob)
      bitmap.close()
    } catch {
      throw new Error('Cette image est illisible. Vérifiez le fichier.')
    }
  }
  // Ne pas faire figurer le nom du fichier local dans la note ni dans les exports.
  const key = 'img-' + crypto.randomUUID().slice(0, 8) + '.' + extensions.get(mime)
  return {
    source: '![Image](attachment:' + key + ')',
    images: { [key]: await imageUrl(blob, data) },
  }
}

export function exportAttachments(images: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(images).map(([name, url]) => [
      name,
      { [imageMime(name)!]: url.slice(url.indexOf(',') + 1) },
    ]),
  )
}

export function importAttachments(
  source: string,
  attachments: Record<string, unknown>,
  warnings: Set<string>,
) {
  const images: Record<string, string> = {}
  const refs = imageReferences(source)
  for (const [name, bundle] of Object.entries(attachments)) {
    const mime = imageMime(name)
    const data =
      mime && bundle && typeof bundle === 'object' && Object.hasOwn(bundle, mime)
        ? (bundle as Record<string, unknown>)[mime]
        : undefined
    try {
      if (!refs.has(name) || !mime || typeof data !== 'string') throw new Error()
      const url = 'data:' + mime + ';base64,' + data.replace(/[\r\n]/g, '')
      validateImage(name, url)
      images[name] = url
    } catch {
      warnings.add(
        'Certaines pièces jointes inutilisées ou incompatibles restent dans le fichier original.',
      )
    }
  }
  return Object.keys(images).length ? images : undefined
}
