import { createHash } from 'node:crypto'
import {
  isKernelLanguage,
  type KernelLanguage as Language,
  type KernelCapabilities,
} from '@trame/execution-contract'
import { exact, record, reject } from './errors'
import { isLoopbackHost } from '../../loopback'

export { kernelLanguages as languages, MiB } from '@trame/execution-contract'
export type { Language }

export interface Profile {
  id: string
  label: string
  version: string
  images: Partial<Record<Language, string>>
  capabilities?: Partial<Record<Language, KernelCapabilities>>
  reuseParquet?: true
  materializeViews?: true
  csvFiles?: true
  rustFunctions?: true
  pythonFunctions?: true
  pythonSessionFunctions?: true
  memoryMiB: number
  timeoutMs: number
  cpus: number
  maxFileMiB: number
}
function bounded(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    reject('invalid')
  return value
}
function profile(raw: unknown): Profile {
  const p = exact(raw, [
    'id',
    'label',
    'images',
    'jupyter',
    'reuseParquet',
    'materializeViews',
    'csvFiles',
    'rustFunctions',
    'pythonFunctions',
    'pythonSessionFunctions',
    'memoryMiB',
    'timeoutMs',
    'cpus',
    'maxFileMiB',
  ])
  const { id, label } = p
  if (
    typeof id !== 'string' ||
    !/^[a-z][a-z0-9-]{0,47}$/.test(id) ||
    typeof label !== 'string' ||
    !/^[\p{L}\p{N} ()+.,_-]{1,60}$/u.test(label) ||
    !label.trim()
  )
    reject('invalid')
  const images: Profile['images'] = {}
  for (const [key, value] of Object.entries(record(p.images))) {
    if (!isKernelLanguage(key) || typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value))
      reject('invalid')
    images[key] = value
  }
  if (!Object.keys(images).length) reject('invalid')
  for (const language of ['rust', 'python'] as const) {
    const enabled = p[language + 'Functions']
    if (
      enabled !== undefined &&
      (enabled !== true || !images[language] || !(images.javascript || images.typescript))
    )
      reject('invalid')
  }
  if (p.reuseParquet !== undefined && (p.reuseParquet !== true || !images.duckdb)) reject('invalid')
  if (p.csvFiles !== undefined && (p.csvFiles !== true || !images.duckdb)) reject('invalid')
  const capabilities: Profile['capabilities'] = {}
  if (p.jupyter !== undefined) {
    if (!Array.isArray(p.jupyter) || !p.jupyter.length) reject('invalid')
    for (const language of p.jupyter) {
      if (
        !isKernelLanguage(language) ||
        !['python', 'r'].includes(language) ||
        !images[language] ||
        capabilities[language]
      )
        reject('invalid')
      capabilities[language] = {
        interactive: true,
        completion: true,
        inspection: true,
        ...(language === 'python' && { parquet: true as const }),
      }
    }
  }
  if (p.materializeViews !== undefined) {
    if (p.materializeViews !== true || !images.duckdb || !images.python || p.maxFileMiB === 0)
      reject('invalid')
    capabilities.python ??= { interactive: false, completion: false, inspection: false, parquet: true }
  }
  if (
    p.pythonSessionFunctions !== undefined &&
    (p.pythonSessionFunctions !== true || !p.pythonFunctions || !capabilities.python?.interactive)
  )
    reject('invalid')
  const settings = {
    id,
    label,
    images,
    ...(p.reuseParquet && { reuseParquet: true as const }),
    ...(p.csvFiles && { csvFiles: true as const }),
    ...(p.rustFunctions === true && { rustFunctions: true as const }),
    ...(p.pythonFunctions === true && { pythonFunctions: true as const }),
    ...(p.pythonSessionFunctions === true && { pythonSessionFunctions: true as const }),
    ...(p.materializeViews && { materializeViews: true as const }),
    ...((p.jupyter || p.materializeViews) && { capabilities }),
    cpus: bounded(p.cpus ?? 1, 1, 8),
    memoryMiB: bounded(p.memoryMiB ?? 512, 128, 8192),
    timeoutMs: bounded(p.timeoutMs ?? 30000, 1000, 300000),
    maxFileMiB: bounded(p.maxFileMiB ?? 1024, 0, 131072),
  }
  return { ...settings, version: createHash('sha256').update(JSON.stringify(settings)).digest('hex') }
}

export function profiles(env: NodeJS.ProcessEnv): Profile[] {
  if (!env.TRAME_RUNNERS) return []
  try {
    if (env.HOST && !isLoopbackHost(env.HOST)) reject('invalid')
    const list: unknown = JSON.parse(env.TRAME_RUNNERS)
    if (!Array.isArray(list) || list.length > 16) reject('invalid')
    const result = list.map(profile)
    if (new Set(result.map((p) => p.id)).size !== result.length) reject('invalid')
    return result
  } catch {
    throw new Error('Configuration des environnements Podman invalide. Vérifiez TRAME_RUNNERS et HOST.')
  }
}

export function publicProfile({ images, ...settings }: Profile) {
  return { ...settings, languages: Object.keys(images) }
}
