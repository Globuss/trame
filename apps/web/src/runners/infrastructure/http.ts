import type { Calculation, Catalog, RunnerGateway, RunnerProfile } from '../application/execution'
import { validateRequest, validateResult } from '@trame/kernels'

// Les Blob sont concaténés par référence. Ne jamais lire un Parquet entier dans le tas JS.
export function encode(profile: RunnerProfile, request: Calculation) {
  const { language, source, inputs, files } = request
  const attachments = Object.entries(files)
  validateRequest({ language, source, inputs, files: attachments.length ? files : undefined })
  const data = new TextEncoder().encode(
    JSON.stringify({
      profile: profile.id,
      version: profile.version,
      language,
      source,
      inputs,
      files: attachments.map(([name, file]) => ({ name, size: file.size })),
    }),
  )
  if (data.length > 12 * 1024 * 1024) throw new Error('Le bloc de calcul dépasse 12 Mio.')
  const size = new ArrayBuffer(4)
  new DataView(size).setUint32(0, data.length)
  return new Blob([size, data, ...attachments.map(([, file]) => file)], {
    type: 'application/octet-stream',
  })
}

export class HttpRunners implements RunnerGateway {
  constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}
  async catalog(signal: AbortSignal): Promise<Catalog> {
    const response = await this.request('/api/runners', {
      signal,
      cache: 'no-store',
      redirect: 'error',
      mode: 'same-origin',
    })
    if (!response.ok) throw new Error('Catalogue des environnements indisponible.')
    const data = await response.json()
    if (!Array.isArray(data?.profiles)) throw new Error('Catalogue des environnements invalide.')
    return data
  }
  async execute(profile: RunnerProfile, calculation: Calculation, signal: AbortSignal) {
    const body = encode(profile, calculation)
    const response = await this.request('/api/runners/run', {
      method: 'POST',
      signal,
      body,
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'X-Trame-Run': '1' },
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.message || 'Échec du calcul isolé.')
    if (typeof data?.error === 'string') throw new Error(data.error)
    if (!data || typeof data.stdout !== 'string' || !Object.hasOwn(data, 'value'))
      throw new Error('Réponse de calcul invalide.')
    return validateResult({ value: data.value, stdout: data.stdout })
  }
}
