import { exact, record, reject } from './errors'
import { languages, MiB, type Language, type Profile } from './profiles'

export const maxMetadata = 12 * MiB
export const maxFiles = 8
export type Attachment = { name: string; size: number }

function validName(name: string) {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) && !['constructor', 'prototype'].includes(name)
}

export function plan(raw: unknown, profiles: Profile[]) {
  const { profile, version, language, source, inputs, files } = exact(raw, [
    'profile',
    'version',
    'language',
    'source',
    'inputs',
    'files',
  ])
  const env = profiles.find((p) => p.id === profile)
  if (!env || env.version !== version) reject('conflict')
  if (typeof language !== 'string' || !languages.includes(language as Language)) reject('invalid')
  const image = env.images[language as Language]
  if (!image) reject('conflict')
  if (typeof source !== 'string' || !Array.isArray(files)) reject('invalid')
  if (
    Buffer.byteLength(source) > 2 * MiB ||
    Buffer.byteLength(JSON.stringify(record(inputs))) > 8 * MiB ||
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
  const stdin = Buffer.from(
    JSON.stringify({ language, source, inputs, files: attachments.map((a) => a.name) }),
  )
  return {
    attachments,
    size,
    job: { image, stdin, cpus: env.cpus, memoryMiB: env.memoryMiB, timeoutMs: env.timeoutMs },
  }
}

export function result(bytes: Buffer) {
  try {
    if (bytes.length > 2 * MiB + 128 * 1024) reject('limit')
    const data = exact(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), [
      'value',
      'stdout',
      'error',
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
      Buffer.byteLength(data.stdout) > 65536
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
    if (Buffer.byteLength(encoded) > 2 * MiB) reject('limit')
    return { value: data.value, stdout: data.stdout }
  } catch {
    return reject('failure')
  }
}
