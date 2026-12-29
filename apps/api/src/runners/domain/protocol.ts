import { compilation } from './compilation'
import { resolvePythonBindings, resolvePythonSession } from './python-bindings'
import { resolveRustModules } from './rust-modules'
import {
  isKernelLanguage,
  isValidCellName,
  delimitedDiagnostic,
  isCallReport,
  readPythonManifest,
  type KernelLanguage,
  type LinkedFileFormat,
  type ParquetRequest,
  MAX_FILES as maxFiles,
  MAX_INPUTS,
  MAX_LOG,
  MAX_METADATA as maxMetadata,
  MAX_RESULT,
  MAX_RELATION_BYTES,
  MAX_SOURCE,
  MiB,
} from '@trame/execution-contract'
import { exact, record, reject } from './errors'
import type { Profile } from './profiles'
import { sessionId, sessionRequest } from './session'
import { readDuckDbTable } from './table-result'
import { parseLakeProjection } from '../../lake/domain/protocol'

export { maxMetadata, maxFiles }
// Une unité de contrôle du journal peut occuper six octets après échappement JSON.
// Réserver aussi les signatures ou le schéma, puis les clés et délimiteurs du message.
export const maxOutputBytes = MAX_RESULT + 6 * MAX_LOG + MAX_LOG + 1024
export type Attachment = { name: string; size: number; format?: Exclude<LinkedFileFormat, 'parquet'> }
export type FileGroup = ParquetRequest & { version: string }

function fileGroup(raw: unknown, env: Profile, files: number, empty: boolean): FileGroup {
  const { id, action } = exact(raw, ['id', 'action'])
  if (!env.reuseParquet || (action !== 'store' && action !== 'read' && action !== 'close'))
    reject('invalid')
  if (action === 'close' ? files || !empty : !files) reject('invalid')
  return { id: sessionId(id), version: env.version, action }
}

function validName(name: string) {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) && !['constructor', 'prototype'].includes(name)
}

export function plan(raw: unknown, profiles: Profile[]) {
  const request = record(raw)
  if (request.relation === undefined) return { ...planJob(request, profiles), relation: undefined }

  // Les entrées du SELECT et celles du consommateur restent disjointes.
  // Aucun chemin, montage ou nom d'image n'est accepté dans le contrat HTTP.
  const { profile, version, language, source, inputs, files, parquet, relation } = exact(request, [
    'profile',
    'version',
    'language',
    'source',
    'inputs',
    'files',
    'parquet',
    'relation',
  ])
  const env = profiles.find((p) => p.id === profile)
  if (!env || env.version !== version) reject('conflict')
  const view = exact(relation, ['name', 'source', 'inputs', 'lake'])
  const { name } = view
  if (
    !env.materializeViews ||
    language !== 'python' ||
    !isValidCellName(name) ||
    Object.hasOwn(record(inputs), name) ||
    typeof view.source !== 'string' ||
    !view.source.trim()
  )
    reject('invalid')
  const client = planJob({ profile, version, language, source, inputs, files: [] }, profiles, { name })
  const maxBytes = Math.min(MAX_RELATION_BYTES, env.maxFileMiB * MiB)
  if (view.lake !== undefined) {
    if (
      !Array.isArray(files) ||
      files.length ||
      parquet !== undefined ||
      Object.keys(record(view.inputs)).length
    )
      reject('invalid')
    const lake = parseLakeProjection(view.lake, view.source)
    return { ...client, relation: { name, lake, maxBytes } }
  }
  const producer = planJob(
    {
      profile,
      version,
      language: 'duckdb',
      source: view.source,
      inputs: view.inputs,
      files,
      parquet,
    },
    profiles,
    { exportRelation: true },
  )
  return {
    ...client,
    size: producer.size,
    attachments: producer.attachments,
    group: producer.group,
    relation: { name, job: producer.job, maxBytes },
  }
}

function planJob(
  raw: unknown,
  profiles: Profile[],
  transfer?: { exportRelation: true } | { name: string },
) {
  const {
    profile,
    version,
    language,
    source,
    inputs,
    files,
    allowPreview,
    ticket,
    session,
    parquet,
    pythonBindings: bindings,
    pythonSession,
    publication,
    rustModules: links,
  } = exact(raw, [
    'profile',
    'version',
    'language',
    'source',
    'inputs',
    'files',
    'allowPreview',
    'ticket',
    'pythonBindings',
    'pythonSession',
    'publication',
    'rustModules',
    'session',
    'parquet',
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
  const capabilities = env.capabilities?.[language]
  const control =
    session === undefined ? undefined : sessionRequest(session, capabilities, source, names.size)
  const readable = language === 'duckdb' || capabilities?.parquet
  if (parquet !== undefined && (!readable || control)) reject('invalid')
  const group =
    parquet === undefined ? undefined : fileGroup(parquet, env, files.length, !source && !names.size)
  if (
    allowPreview !== undefined &&
    (allowPreview !== true || language !== 'duckdb' || group?.action === 'close')
  )
    reject('invalid')
  if (
    [...names].some((key) => !validName(key)) ||
    names.size > 500 ||
    (files.length && (!readable || control))
  )
    reject('invalid')
  let size = 0
  const fileFormats = new Map<string, LinkedFileFormat>()
  const attachments: Attachment[] = files.map((f) => {
    const { name, size: bytes, format } = exact(f, ['name', 'size', 'format'])
    if (format !== undefined && (!env.csvFiles || (format !== 'csv' && format !== 'tsv')))
      reject('invalid')
    if (
      typeof name !== 'string' ||
      !validName(name) ||
      names.has(name) ||
      typeof bytes !== 'number' ||
      !Number.isSafeInteger(bytes) ||
      bytes < (format ? 1 : 12)
    )
      reject('invalid')
    names.add(name)
    size += bytes
    if (size > env.maxFileMiB * MiB) reject('limit')
    if (!format) return { name, size: bytes }
    fileFormats.set(name, format)
    return { name, size: bytes, format }
  })
  const cache = language === 'rust' ? compilation(env.version, source, ticket) : undefined
  if (ticket !== undefined && !cache) reject('invalid')
  const wasm = cache?.cached?.wasm
  const pythonFunctions =
    language === 'python' && (!control || control.action === 'open' || control.action === 'run')
      ? env.pythonFunctions
      : undefined
  if (
    publication !== undefined &&
    (!env.pythonSessionFunctions ||
      !pythonFunctions ||
      !control ||
      sessionId(publication) === control.id)
  )
    reject('invalid')
  if (pythonSession !== undefined && bindings !== undefined) reject('invalid')
  const live = resolvePythonSession(pythonSession, env, language, names)
  const python = resolvePythonBindings(bindings, env, language, names)
  const callAliases = new Set(live ? live.targets.keys() : python?.aliases)
  const rustModules = resolveRustModules(links, env, language, names, callAliases)
  for (const module of rustModules ?? [])
    for (const fn of module.functions) callAliases.add(module.namespace + '.' + fn.name)
  const stdin = Buffer.from(
    JSON.stringify(
      control?.cursor !== undefined
        ? { language, op: control.action, source, cursor: control.cursor }
        : {
            language,
            source,
            inputs,
            allowPreview,
            wasm,
            rustModules,
            pythonBindings: python?.groups,
            pythonAliases: live && [...live.targets.keys()],
            publication,
            pythonFunctions,
            // Une image récente garde le format historique face à une API
            // qui ne demande pas les métadonnées de table.
            ...(language === 'duckdb' && { tableMetadata: true }),
            ...(transfer && 'exportRelation' in transfer && { exportRelation: true }),
            files: transfer && 'name' in transfer ? [transfer.name] : attachments.map((a) => a.name),
            fileFormats: fileFormats.size ? Object.fromEntries(fileFormats) : undefined,
          },
    ),
  )
  return {
    attachments,
    language,
    group,
    live,
    allowPreview,
    session: control && { ...control, version: env.version, language, pythonFunctions },
    pythonFunctions,
    cache,
    callAliases,
    size: group?.action === 'read' ? 0 : size,
    job: { image, stdin, cpus: env.cpus, memoryMiB: env.memoryMiB, timeoutMs: env.timeoutMs },
  }
}

type ResultPolicy = {
  language?: KernelLanguage
  allowPreview?: boolean
  attachments?: readonly Attachment[]
  callAliases?: ReadonlySet<string>
  cache?: ReturnType<typeof compilation>
  pythonFunctions?: true
}

export function result(
  bytes: Buffer,
  { cache, pythonFunctions, callAliases, attachments, allowPreview, language }: ResultPolicy = {},
) {
  try {
    if (bytes.length > maxOutputBytes) reject('limit')
    const data = exact(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)), [
      'value',
      'stdout',
      'error',
      'wasm',
      'functions',
      'calls',
      'truncated',
      'schema',
    ])
    if (
      typeof data.error === 'string' &&
      data.error.length > 0 &&
      data.error.length <= 2048 &&
      Object.keys(data).length === 1
    )
      return {
        error: attachments?.some((file) => file.format)
          ? (delimitedDiagnostic(data.error) ?? data.error)
          : data.error,
      }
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
    if (allowPreview || data.schema !== undefined) {
      if (language !== 'duckdb' || (!allowPreview && data.truncated !== undefined)) reject('failure')
      return readDuckDbTable(data)
    }
    if (data.truncated !== undefined) reject('failure')
    if (data.calls !== undefined) {
      if (
        !callAliases ||
        !isCallReport(data.calls, callAliases) ||
        data.functions !== undefined ||
        data.wasm !== undefined
      )
        reject('failure')
      return { value: data.value, stdout: data.stdout, calls: data.calls }
    }
    if (Object.hasOwn(data, 'functions') && !Object.hasOwn(data, 'wasm')) {
      if (!pythonFunctions) reject('failure')
      const functions = readPythonManifest(data.functions)
      if (!functions || Buffer.byteLength(JSON.stringify(data.functions)) > MAX_LOG) reject('failure')
      return { value: data.value, stdout: data.stdout, ...(functions.length && { functions }) }
    }
    const functions = cache?.cached?.functions ?? data.functions
    const response = {
      value: data.value,
      stdout: data.stdout,
      ...(functions !== undefined && { functions }),
    }
    if (!Object.hasOwn(data, 'wasm')) return response
    if (!cache || cache.cached) return reject('failure')
    return { ...response, ticket: cache.seal(data.wasm, functions) }
  } catch {
    return reject('failure')
  }
}
