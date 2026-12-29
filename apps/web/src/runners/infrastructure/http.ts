import {
  isKernelLanguage,
  isCallReport,
  isPythonManifest,
  isRustManifest,
  MAX_RUST_TICKET,
  isDuckDbResult,
  isTableSchema,
  isTableTransfer,
  matchesTableSchema,
} from '@trame/execution-contract'
import { KernelCellError } from '../application/interactiveKernels'
import {
  RunnerRequestError,
  type Calculation,
  type Catalog,
  type RunnerGateway,
  type RunnerProfile,
} from '../application/execution'
import { validateResult } from '@trame/kernels'
import { authorizeProjection } from '@/lake/storage'
import { encode } from './encode'

function validCapabilities(profile: RunnerProfile) {
  for (const language of ['python', 'rust'] as const) {
    const enabled = profile[`${language}Functions`]
    if (
      enabled !== undefined &&
      (enabled !== true ||
        !profile.languages.includes(language) ||
        !profile.languages.some((lang) => lang === 'typescript' || lang === 'javascript'))
    )
      return false
  }
  if (
    profile.reuseParquet !== undefined &&
    (profile.reuseParquet !== true || !profile.languages.includes('duckdb'))
  )
    return false
  if (
    profile.csvFiles !== undefined &&
    (profile.csvFiles !== true || !profile.languages.includes('duckdb'))
  )
    return false
  const { capabilities, languages } = profile
  if (
    profile.materializeViews !== undefined &&
    (profile.materializeViews !== true ||
      !capabilities?.python?.parquet ||
      !languages.includes('duckdb') ||
      !profile.maxFileMiB)
  )
    return false
  if (
    profile.pythonSessionFunctions !== undefined &&
    (profile.pythonSessionFunctions !== true ||
      !profile.pythonFunctions ||
      !capabilities?.python?.interactive)
  )
    return false
  if (capabilities === undefined) return true
  return (
    !!capabilities &&
    typeof capabilities === 'object' &&
    !Array.isArray(capabilities) &&
    Object.entries(capabilities).every(
      ([language, caps]) =>
        isKernelLanguage(language) &&
        languages.includes(language) &&
        (caps?.parquet === undefined || (language === 'python' && caps.parquet === true)) &&
        typeof caps?.interactive === 'boolean' &&
        typeof caps?.completion === 'boolean' &&
        typeof caps?.inspection === 'boolean',
    )
  )
}

function httpFailure(status: number, message?: unknown) {
  const fallback: Record<number, string> = {
    403: 'Requête refusée. Ouvrez Trame depuis l’adresse locale du serveur et réessayez.',
    404: 'Cette instance de Trame ne propose pas l’API de calcul. Redémarrez le serveur à jour avec npm run start:podman.',
    415: 'Format de calcul refusé. Le serveur attend un flux binaire avec sa longueur.',
  }
  const detail = typeof message === 'string' ? message.trim().slice(0, 2048) : ''
  const reason = detail || fallback[status] || 'Le service de calcul a rejeté la requête.'
  return new RunnerRequestError(status, 'HTTP ' + status + '. ' + reason)
}

function readFunctions(value: unknown, { language, session }: Calculation, profile: RunnerProfile) {
  if (value === undefined) return
  if (language === 'rust') {
    if (!isRustManifest(value)) throw new Error('Signatures de fonctions Rust invalides.')
    return profile.rustFunctions ? value : undefined
  }
  if (
    language !== 'python' ||
    !profile.pythonFunctions ||
    (session && !['open', 'run'].includes(session.action))
  )
    throw new Error('Signatures de fonctions inattendues.')
  if (!isPythonManifest(value)) throw new Error('Signatures de fonctions Python invalides.')
  return value
}

function readCalls(value: unknown, request: Calculation) {
  if (value === undefined) return
  const aliases = new Set(request.pythonBindings?.flatMap((group) => Object.keys(group.names)))
  for (const binding of request.pythonSession?.bindings ?? []) aliases.add(binding.alias)
  for (const module of request.rustModules ?? [])
    for (const name of module.names) aliases.add(module.namespace + '.' + name)
  if (!isCallReport(value, aliases)) throw new Error('Historique des appels invalide.')
  return value
}

function readSchema(schema: unknown, rows: unknown, request: Calculation) {
  if (schema === undefined) return
  if (
    request.language !== 'duckdb' ||
    request.parquet?.action === 'close' ||
    !isTableSchema(schema) ||
    schema.format !== 'duckdb' ||
    !matchesTableSchema(schema, rows)
  )
    throw new Error('Schéma DuckDB inattendu ou invalide.')
  return schema
}

function readTransfer(transfer: unknown, request: Calculation) {
  const expected = request.relation?.lake
  if (transfer === undefined && !expected) return
  if (
    request.language !== 'python' ||
    !request.relation ||
    !isTableTransfer(transfer) ||
    transfer.name !== request.relation.name ||
    transfer.lake?.tableId !== expected?.tableId ||
    transfer.lake?.version !== expected?.version
  )
    throw new Error('Reçu de transfert inattendu ou invalide.')
  return transfer
}

export class HttpRunners implements RunnerGateway {
  constructor(private readonly request: typeof fetch = (...args) => fetch(...args)) {}
  private async send(path: string, signal: AbortSignal, options?: RequestInit) {
    signal.throwIfAborted()
    let response: Response
    try {
      response = await this.request(path, {
        ...options,
        signal,
        cache: 'no-store',
        redirect: 'error',
        mode: 'same-origin',
      })
    } catch {
      signal.throwIfAborted()
      throw new RunnerRequestError(
        0,
        'Connexion à Trame impossible. Vérifiez que le serveur local est démarré.',
      )
    }
    signal.throwIfAborted()
    // Le catalogue apparaît hors du carnet. Ne jamais y recopier le corps d’une erreur.
    if (!response.ok && options?.method !== 'POST') throw httpFailure(response.status)
    const data = await response.json().catch((error: unknown) => {
      signal.throwIfAborted()
      if (response.ok && error instanceof TypeError)
        throw new RunnerRequestError(0, 'Connexion interrompue pendant la réception du résultat.')
      return null
    })
    signal.throwIfAborted()
    if (!response.ok) throw httpFailure(response.status, data?.message)
    return data
  }
  async catalog(signal: AbortSignal): Promise<Catalog> {
    const data = await this.send('/api/runners', signal)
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
          !p.languages.every(isKernelLanguage) ||
          !validCapabilities(p),
      )
    )
      throw new Error('Catalogue de calcul incompatible. Vérifiez que Trame et son serveur sont à jour.')
    return data
  }
  async execute(profile: RunnerProfile, calculation: Calculation, signal: AbortSignal) {
    signal.throwIfAborted()
    const snapshot = calculation.relation?.lake
    const access = snapshot && (await authorizeProjection(snapshot))
    const body = await encode(profile, calculation, signal, access?.metadata)
    access?.check()
    const data = await this.send('/api/runners/run', signal, {
      method: 'POST',
      body,
      ...((calculation.session?.action === 'close' || calculation.parquet?.action === 'close') && {
        keepalive: true,
      }),
      // Préserver l’origine locale exigée par l’API malgré la politique globale no-referrer.
      referrerPolicy: 'same-origin',
      headers: { 'X-Trame-Run': '1' },
    })
    access?.check()
    if (typeof data?.error === 'string') throw new KernelCellError(data.error)
    if (!data || typeof data.stdout !== 'string' || !Object.hasOwn(data, 'value'))
      throw new Error('Réponse de calcul invalide.')
    const preview = calculation.language === 'duckdb' && calculation.allowPreview
    if (preview ? !isDuckDbResult(data.value, data.truncated) : data.truncated !== undefined)
      throw new Error('Aperçu DuckDB inattendu ou invalide.')
    const rust = calculation.language === 'rust'
    const functions = readFunctions(data.functions, calculation, profile)
    const calls = readCalls(data.calls, calculation)
    const schema = readSchema(data.schema, data.value, calculation)
    const transfer = readTransfer(data.transfer, calculation)
    const result = validateResult({
      ...(calls && { calls }),
      ...(schema && { schema }),
      ...(transfer && { transfer }),
      value: data.value,
      stdout: data.stdout,
      ...(data.truncated === true && { truncated: true }),
      ...(functions && { functions }),
    })
    if (rust && typeof data.ticket === 'string' && data.ticket.length <= MAX_RUST_TICKET)
      return { ...result, ticket: data.ticket }
    return result
  }
}
