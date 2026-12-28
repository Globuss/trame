import { lstat, mkdir, mkdtemp, open, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { Frame } from '../application/frame'
import type { StagingPort } from '../application/execute'
import type { RunnerJob } from '../application/ports'
import type { Attachment } from '../domain/protocol'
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

async function save(path: string, size: number, frame: Frame, remaining: number) {
  const file = await open(path, 'wx+', 0o600)
  try {
    let written = 0
    let checkAt = 256 * MiB
    for await (const chunk of frame.read(size)) {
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
    const magic = Buffer.alloc(4)
    for (const position of [0, size - 4]) {
      const { bytesRead } = await file.read(magic, 0, 4, position)
      if (bytesRead !== 4 || !magic.equals(Buffer.from('PAR1'))) reject('invalid')
    }
  } finally {
    await file.close()
  }
}

export class PrivateStaging implements StagingPort {
  async withFiles<T>(
    items: Attachment[],
    frame: Frame,
    signal: AbortSignal,
    run: (files: RunnerJob['files']) => Promise<T>,
  ) {
    if (!items.length) return run([])
    const base = await root()
    let remaining = items.reduce((sum, f) => sum + f.size, 0)
    await checkSpace(base, remaining)
    const directory = await mkdtemp(join(base, 'trame-run-'))
    try {
      const files: RunnerJob['files'] = []
      for (const { size, name } of items) {
        signal.throwIfAborted()
        const path = join(directory, files.length + '.parquet')
        await save(path, size, frame, remaining)
        remaining -= size
        files.push({ path, name })
      }
      return await run(files)
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}
