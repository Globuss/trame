import { isKernelLanguage } from '@trame/execution-contract'
import type { Calculation, Catalog, RunnerGateway, RunnerProfile } from '../application/execution'
import { validateResult } from '@trame/kernels'
import { encode } from './encode'

export class HttpRunners implements RunnerGateway {
  constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}
  async catalog(signal: AbortSignal): Promise<Catalog> {
    const response = await this.request('/api/runners', {
      signal,
      cache: 'no-store',
      redirect: 'error',
      mode: 'same-origin',
    }).catch(() => {
      signal.throwIfAborted()
      throw new Error('Connexion à Trame impossible. Vérifiez que le serveur local est démarré.')
    })
    if (response.status === 404)
      throw new Error(
        'Cette instance de Trame ne propose pas l’API de calcul. Redémarrez le serveur à jour avec npm run start:podman.',
      )
    if (!response.ok)
      throw new Error('Le service de calcul a répondu avec une erreur HTTP ' + response.status + '.')
    const data = await response.json().catch(() => null)
    if (
      typeof data?.available !== 'boolean' ||
      typeof data?.enabled !== 'boolean' ||
      !Array.isArray(data.profiles) ||
      data.profiles.some(
        (p: RunnerProfile) =>
          !p ||
          typeof p.label !== 'string' ||
          typeof p.id !== 'string' ||
          typeof p.version !== 'string' ||
          !Array.isArray(p.languages) ||
          !p.languages.every(isKernelLanguage),
      )
    )
      throw new Error('Catalogue de calcul incompatible. Vérifiez que Trame et son serveur sont à jour.')
    return data
  }
  async execute(profile: RunnerProfile, calculation: Calculation, signal: AbortSignal) {
    const body = await encode(profile, calculation, signal)
    signal.throwIfAborted()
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
    const result = validateResult({ value: data.value, stdout: data.stdout })
    if (
      calculation.language === 'rust' &&
      typeof data.ticket === 'string' &&
      data.ticket.length <= 512 * 1024 + 64
    )
      return { ...result, ticket: data.ticket }
    return result
  }
}
