import { compilation } from './compilation'
import {
  isKernelLanguage,
  MAX_FILES as maxFiles,
  MAX_INPUTS,
  MAX_LOG,
  MAX_METADATA as maxMetadata,
  MAX_RESULT,
  MAX_SOURCE,
  MiB,
} from '@trame/execution-contract'
import { exact, record, reject } from './errors'
import type { Profile } from './profiles'

export { maxMetadata, maxFiles }
export type Attachment = { name: string; size: number }

function validName(name: string) {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) && !['constructor', 'prototype'].includes(name)
}

export function plan(raw: unknown, profiles: Profile[]) {
  const { profile, version, language, source, inputs, files, ticket } = exact(raw, [
    'profile',
    'version',
    'language',
    'source',
    'inputs',
    'files',
    'ticket',
  ])
  const env = profiles.find((p) => p.id === profile)
  if (!env || env.version !== version) reject('conflict')
  if (!isKernelLanguage(language)) reject('invalid')
  const image = env.images[language]
  if (!image) reject('conflict')
  if (typeof source !== 'string' || !Array.isArray(files)) reject('invalid')
  if (
    Buffer.byteLength(source) > MAX_SOURCE ||
    Buffer.byteLength(JSON.stringify(record(inputs))) > MAX_INPUTS ||
    files.length > maxFiles
  )
    reject('limit')
  const names = new Set(Object.keys(record(inputs)))
  if (
    [...names].some((key) => !validName(key)) ||
    names.size > 500 ||
    (files.length && language !== 'duckdb')
  )
    reject('invalid')
  let size = 0
  const attachments: Attachment[] = files.map((f) => {
    const { name, size: bytes } = exact(f, ['name', 'size'])
    if (
      typeof name !== 'string' ||
      !validName(name) ||
      names.has(name) ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 12
    )
      reject('invalid')
    names.add(name)
    size += bytes
    if (size > env.maxFileMiB * MiB) reject('limit')
    return { name, size: bytes }
  })
  const cache = language === 'rust' ? compilation(env.version, source) : undefined
  if (ticket !== undefined && !cache) reject('invalid')
  const wasm = cache?.restore(ticket)
  const stdin = Buffer.from(
    JSON.stringify({ language, source, inputs, wasm, files: attachments.map((a) => a.name) }),
  )
  return {
    attachments,
    cache,
    size,
    job: { image, stdin, cpus: env.cpus, memoryMiB: env.memoryMiB, timeoutMs: env.timeoutMs },
  }
}

export function result(bytes: Buffer, cache?: ReturnType<typeof compilation>) {
  try {
    if (bytes.length > MAX_RESULT + 128 * 1024) reject('limit')
    const data = exact(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), [
      'value',
      'stdout',
      'error',
      'wasm',
    ])
    if (
      typeof data.error === 'string' &&
      data.error.length > 0 &&
      data.error.length <= 2048 &&
      Object.keys(data).length === 1
    )
      return { error: data.error }
    if (
      !Object.hasOwn(data, 'value') ||
      typeof data.stdout !== 'string' ||
      Object.hasOwn(data, 'error') ||
      Buffer.byteLength(data.stdout) > MAX_LOG
    )
      reject('failure')
    const encoded = JSON.stringify(data.value, (_key, entry: unknown) => {
      if (
        typeof entry === 'number' &&
        (!Number.isFinite(entry) || (Number.isInteger(entry) && !Number.isSafeInteger(entry)))
      )
        reject('failure')
      return entry
    })
    if (Buffer.byteLength(encoded) > MAX_RESULT) reject('limit')
    const response = { value: data.value, stdout: data.stdout }
    if (!Object.hasOwn(data, 'wasm')) return response
    if (!cache) return reject('failure')
    return { ...response, ticket: cache.seal(data.wasm) }
  } catch {
    return reject('failure')
  }
}
