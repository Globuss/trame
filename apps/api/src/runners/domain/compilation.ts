import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { reject } from './errors'

// Seul l’onglet conserve le module. Une nouvelle clé à chaque démarrage invalide
// les compilations précédentes sans conserver de code ou de valeurs sur le serveur.
const key = randomBytes(32)
const maxBase64 = 512 * 1024
const signatureLength = 64

export function compilation(version: string, source: string) {
  function sign(wasm: string) {
    return createHmac('sha256', key)
      .update(JSON.stringify([version, source, wasm]))
      .digest()
  }
  return {
    seal(wasm: unknown) {
      if (
        typeof wasm !== 'string' ||
        wasm.length > maxBase64 ||
        !/^AGFzbQ[A-Za-z0-9+/]*={0,2}$/.test(wasm)
      )
        return reject('failure')
      return sign(wasm).toString('hex') + wasm
    },
    restore(ticket: unknown) {
      if (ticket === undefined) return
      if (typeof ticket !== 'string' || ticket.length > maxBase64 + signatureLength)
        return reject('invalid')
      const signature = Buffer.from(ticket.slice(0, signatureLength), 'hex')
      const wasm = ticket.slice(signatureLength)
      // Cache périmé, autre image ou code différent : recompiler à partir de la source.
      if (signature.length === 32 && timingSafeEqual(signature, sign(wasm))) return wasm
    },
  }
}
