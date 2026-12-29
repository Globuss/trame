import { lstat, mkdir, mkdtemp, open, rm, statfs, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { TextDecoder } from 'node:util'
import { isValidCellName, KERNEL_IDLE_MS, MAX_RELATION_BYTES } from '@trame/execution-contract'
import type { Frame } from '../application/frame'
import type { StagingPort } from '../application/execute'
import type { RunnerJob } from '../application/ports'
import type { Attachment, FileGroup } from '../domain/protocol'
import { MiB } from '../domain/profiles'
import { reject } from '../domain/errors'

async function root() {
  const uid = process.getuid?.()
  if (!uid) reject('unavailable')
  const base = join(process.platform === 'darwin' ? '/private/tmp' : '/tmp', 'trame-podman-' + uid)
  await mkdir(base, { recursive: true, mode: 0o700 })
  const stat = await lstat(base)
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o7777) !== 0o700) reject('unavailable')
  return base
}
async function checkSpace(base: string, bytes: number) {
  const disk = await statfs(base)
  if (disk.bavail * disk.bsize < bytes + 4096 * MiB) reject('space')
}

function verifyText(decoder: TextDecoder, chunk?: Buffer) {
  if (chunk?.includes(0)) reject('invalid')
  try {
    // Un caractère UTF-8 peut chevaucher deux fragments du flux.
    decoder.decode(chunk, { stream: !!chunk })
  } catch {
    reject('invalid')
  }
}

async function verifyParquet(file: FileHandle, size: number, problem: 'invalid' | 'relation') {
  if (size < 12) reject(problem)
  const magic = Buffer.alloc(4)
  for (const position of [0, size - 4]) {
    const { bytesRead } = await file.read(magic, 0, 4, position)
    if (bytesRead !== 4 || !magic.equals(Buffer.from('PAR1'))) reject(problem)
  }
}

async function save(path: string, { size, format }: Attachment, frame: Frame, remaining: number) {
  const file = await open(path, 'wx+', 0o600)
  try {
    const text = format && new TextDecoder('utf-8', { fatal: true })
    let written = 0
    let checkAt = 256 * MiB
    for await (const chunk of frame.read(size)) {
      if (text) verifyText(text, chunk)
      if (written >= checkAt) {
        await checkSpace(path, remaining - written)
        checkAt += 256 * MiB
      }
      let offset = 0
      while (offset < chunk.length) {
        const { bytesWritten } = await file.write(chunk, offset, chunk.length - offset)
        if (!bytesWritten) reject('failure')
        offset += bytesWritten
        written += bytesWritten
      }
    }
    if (text) return verifyText(text)
    await verifyParquet(file, size, 'invalid')
  } finally {
    await file.close()
  }
}

type Produce = (output: NonNullable<RunnerJob['output']>) => Promise<void>

async function produceParquet(path: string, maxBytes: number, signal: AbortSignal, produce: Produce) {
  // Garder le descripteur initial ouvert pour détecter un remplacement du fichier.
  const file = await open(path, 'wx+', 0o600)
  try {
    const original = await file.stat({ bigint: true })
    signal.throwIfAborted()
    await produce({ path, maxBytes })
    signal.throwIfAborted()
    const saved = await lstat(path, { bigint: true }).catch(() => reject('relation'))
    if (
      !saved.isFile() ||
      saved.dev !== original.dev ||
      saved.ino !== original.ino ||
      saved.uid !== original.uid ||
      saved.nlink !== 1n ||
      (saved.mode & 0o7777n) !== 0o600n ||
      saved.size > maxBytes
    )
      reject('relation')
    const bytes = Number(saved.size)
    await verifyParquet(file, bytes, 'relation')
    return bytes
  } finally {
    await file.close()
  }
}

function remove(directory: string) {
  return rm(directory, { recursive: true, force: true, maxRetries: 3 })
}

function mounts(directory: string, items: Attachment[]) {
  return items.map(({ name, format }, index) => {
    if (format !== undefined && format !== 'csv' && format !== 'tsv') reject('invalid')
    return { name, path: join(directory, index + '.' + (format ?? 'parquet')) }
  })
}

async function upload(items: Attachment[], frame: Frame, signal: AbortSignal) {
  const base = await root()
  let remaining = items.reduce((sum, f) => sum + f.size, 0)
  await checkSpace(base, remaining)
  const directory = await mkdtemp(join(base, 'trame-run-'))
  try {
    for (const [index, { path }] of mounts(directory, items).entries()) {
      signal.throwIfAborted()
      await save(path, items[index], frame, remaining)
      remaining -= items[index].size
    }
    return directory
  } catch (error) {
    await remove(directory)
    throw error
  }
}

type StoredGroup = {
  version: string
  files: Pick<Attachment, 'size' | 'format'>[]
  directory?: string
  active?: Promise<unknown>
  closing?: Promise<void>
  idle?: NodeJS.Timeout
}

async function prepare(
  entry: StoredGroup,
  items: Attachment[],
  frame: Frame,
  signal: AbortSignal,
  action: 'store' | 'read',
) {
  if (action === 'store') entry.directory = await upload(items, frame, signal)
  if (!entry.directory) reject('expired')
  const files = mounts(entry.directory, items)
  if (action === 'read') {
    for (const [i, file] of files.entries()) {
      const stat = await lstat(file.path).catch(() => undefined)
      if (!stat?.isFile() || stat.size !== entry.files[i].size) reject('expired')
    }
  }
  if (entry.closing) reject('expired')
  signal.throwIfAborted()
  return files
}

export class PrivateStaging implements StagingPort {
  private readonly groups = new Map<string, StoredGroup>()
  private stopped = false

  private async discard(id: string, entry: StoredGroup) {
    // Garder le dossier tant que le conteneur peut encore le lire. La clé reste
    // réservée pendant le nettoyage pour éviter deux dépôts concurrents.
    await entry.active?.catch(() => undefined)
    if (entry.directory) await remove(entry.directory)
    this.groups.delete(id)
  }

  private close(id: string, entry: StoredGroup) {
    clearTimeout(entry.idle)
    return (entry.closing ??= this.discard(id, entry))
  }

  async shutdown() {
    this.stopped = true
    await Promise.all([...this.groups].map(([id, entry]) => this.close(id, entry)))
  }

  async withRelation<T>(
    name: string,
    maxBytes: number,
    signal: AbortSignal,
    produce: Produce,
    consume: (files: RunnerJob['files'], bytes: number) => Promise<T>,
  ) {
    if (this.stopped) reject('unavailable')
    signal.throwIfAborted()
    if (!isValidCellName(name)) reject('invalid')
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 12 || maxBytes > MAX_RELATION_BYTES)
      reject('limit')
    const base = await root()
    await checkSpace(base, maxBytes)
    // Jamais de résultat intermédiaire dans un lot réutilisable de fichiers sources.
    const directory = await mkdtemp(join(base, 'trame-relation-'))
    try {
      const path = join(directory, '0.parquet')
      const bytes = await produceParquet(path, maxBytes, signal, produce)
      signal.throwIfAborted()
      const value = await consume([{ name, path }], bytes)
      signal.throwIfAborted()
      return value
    } finally {
      await remove(directory)
    }
  }

  async withFiles<T>(
    items: Attachment[],
    frame: Frame,
    signal: AbortSignal,
    run: (files: RunnerJob['files']) => Promise<T>,
    group?: FileGroup,
  ) {
    if (!group) {
      if (!items.length) return run([])
      const directory = await upload(items, frame, signal)
      try {
        return await run(mounts(directory, items))
      } finally {
        await remove(directory)
      }
    }

    if (this.stopped) reject('unavailable')
    const { id, version, action } = group
    const current = this.groups.get(id)
    if (current && current.version !== version) reject('expired')
    if (action === 'close') {
      if (current) await this.close(id, current)
      return run([])
    }
    if (!items.length) reject('invalid')
    if (action === 'store' && current) reject('conflict')
    if (action === 'read' && (!current || current.closing)) reject('expired')
    if (current?.active || (!current && this.groups.size >= 4)) reject('busy')
    const entry: StoredGroup = current ?? {
      version,
      files: items.map(({ size, format }) => ({ size, format })),
    }
    if (
      entry.files.length !== items.length ||
      items.some((file, i) => file.size !== entry.files[i].size || file.format !== entry.files[i].format)
    )
      reject('invalid')
    this.groups.set(id, entry)
    clearTimeout(entry.idle)
    let keep = false
    try {
      const pending = prepare(entry, items, frame, signal, action).then((files) => {
        keep = action === 'read'
        return run(files)
      })
      entry.active = pending
      const response = await pending
      signal.throwIfAborted()
      // Une erreur de cellule est renvoyée dans une réponse HTTP réussie.
      if (action === 'store') keep = !(response && typeof response === 'object' && 'error' in response)
      return response
    } finally {
      entry.active = undefined
      if (!keep) await this.close(id, entry)
      else if (!entry.closing) {
        entry.idle = setTimeout(() => {
          void this.close(id, entry).catch(() => undefined)
        }, KERNEL_IDLE_MS).unref()
      }
    }
  }
}
