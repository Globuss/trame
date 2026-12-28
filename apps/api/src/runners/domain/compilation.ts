import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { isRustManifest, MAX_LOG, MAX_RUST_TICKET, type RustFunction } from '@trame/execution-contract'
import { reject } from './errors'

// Le serveur ne garde ni le module ni la source entre deux calculs.
// L'empreinte permet de réutiliser le code compilé uniquement pour sa source.
// La signature lie également son interface au profil qui l'a compilé.
const key = randomBytes(32)
const maxBase64 = 512 * 1024
const signatureLength = 64
type Artifact = { digest: string; wasm: string; functions?: RustFunction[] }

function sign(version: string, payload: string) {
  return createHmac('sha256', key).update(version).update('\0').update(payload).digest()
}

export function readArtifact(version: string, ticket: unknown): Artifact | undefined {
  if (typeof ticket !== 'string' || ticket.length > MAX_RUST_TICKET) return reject('invalid')
  const signature = Buffer.from(ticket.slice(0, signatureLength), 'hex')
  const payload = ticket.slice(signatureLength)
  if (signature.length !== 32 || !timingSafeEqual(signature, sign(version, payload))) return
  return JSON.parse(payload)
}

export function compilation(version: string, source: string, ticket?: unknown) {
  const digest = createHash('sha256').update(source).digest('hex')
  const artifact = ticket === undefined ? undefined : readArtifact(version, ticket)
  const cached = artifact?.digest === digest ? artifact : undefined
  return {
    cached,
    seal(wasm: unknown, functions?: unknown) {
      if (
        typeof wasm !== 'string' ||
        wasm.length > maxBase64 ||
        !/^AGFzbQ[A-Za-z0-9+/]*={0,2}$/.test(wasm) ||
        (functions !== undefined &&
          (!isRustManifest(functions) || Buffer.byteLength(JSON.stringify(functions)) > MAX_LOG))
      )
        return reject('failure')
      const payload = JSON.stringify({ digest, wasm, functions })
      return sign(version, payload).toString('hex') + payload
    },
  }
}
