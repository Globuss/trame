import { describe, expect, it, vi } from 'vitest'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { exportRegistry } from '@/lib/registry-export'
import { IsolatedExecution, type RunnerProfile } from './application/execution'
import { HttpRunners } from './infrastructure/http'
import {
  browserCompatible,
  checkProfile,
  compatibleProfiles,
  ProfileRequired,
} from './application/capabilities'

const profile: RunnerProfile = {
  id: 'jupyter',
  label: 'Jupyter',
  version: 'a'.repeat(64),
  languages: ['duckdb', 'python'],
  cpus: 1,
  memoryMiB: 768,
  maxFileMiB: 32768,
  timeoutMs: 30000,
  capabilities: { python: { interactive: true, completion: true, inspection: true, parquet: true } },
  reuseParquet: true,
}

function setup() {
  const files = { ventes: new File(['PAR1....PAR1'], 'privé.parquet') }
  const requests: {
    language: string
    parquet: { id: string; action: string }
    bytes: number
    files: { name: string }[]
  }[] = []
  let expired = false
  const http = new HttpRunners(async (_url, options) => {
    const packet = await (options!.body as Blob).arrayBuffer()
    const offset = new DataView(packet).getUint32(0) + 4
    const metadata = JSON.parse(new TextDecoder().decode(packet.slice(4, offset)))
    requests.push({ ...metadata, bytes: packet.byteLength - offset })
    if (expired && metadata.parquet.action === 'read') return Response.json({}, { status: 410 })
    return Response.json({ value: [{ n: 42 }], stdout: '' })
  })
  const runner = new IsolatedExecution(profile, http)
  return {
    runner,
    files,
    requests,
    expire: () => {
      expired = true
    },
  }
}

describe('Partage temporaire d’un lot Parquet', () => {
  it('distingue la lecture d’un fichier de celle d’une vue explicite dans Python', () => {
    const view = {
      ...makeCell('sql', 'ventes', 'SELECT 1'),
      engine: 'duckdb' as const,
      view: true as const,
    }
    const cells = [view, makeCell('python', 'n', 'ventes.count("*").fetchone()[0]', [view.id])]
    const next = { ...profile, materializeViews: true as const }
    expect(browserCompatible(cells)).toBe(false)
    expect(compatibleProfiles(cells, [profile, next])).toEqual([next])
    expect(() => checkProfile(cells, profile)).toThrow(ProfileRequired)
    expect(() => checkProfile(cells, next, true)).toThrow(/reproductible/)
    expect(() => checkProfile(cells, next)).not.toThrow()
    expect(browserCompatible([view])).toBe(true)
  })
  it('relie le fichier à Python avec un profil compatible sans confondre l’aperçu et les données', async () => {
    const file = { ...makeCell('data', 'ventes', ''), parquet: true as const }
    const python = makeCell('python', 'total', 'ventes.count("*").fetchone()[0]', [file.id])
    const cells = [file, python]
    const session = new Session(blank('Test', cells))
    const { runner, files, requests } = setup()
    expect(compatibleProfiles(cells, [{ ...profile, capabilities: undefined }, profile])).toEqual([
      profile,
    ])
    await expect(session.run(python.id)).rejects.toBeInstanceOf(ProfileRequired)
    session.setEnvironment(runner)
    await session.attachFile(file, files.ventes, 0)
    await session.run(python.id)
    expect(requests.map((r) => [r.language, r.parquet.action, r.bytes])).toEqual([
      ['duckdb', 'store', 12],
      ['python', 'read', 0],
    ])
    expect(requests[0].parquet.id).toBe(requests[1].parquet.id)
    expect(requests[1].files[0].name).toBe('ventes')
    expect(exportRegistry(session.registry)).not.toContain(requests[0].parquet.id)
    expect(JSON.stringify(requests)).not.toContain('privé')
    session.release()
    await vi.waitFor(() => expect(requests.at(-1)?.parquet.action).toBe('close'))
    session.setInteractive(true)
    await expect(session.run(python.id)).rejects.toThrow(/mode reproductible/)
  })

  it('une référence périmée autorise un seul nouvel envoi et deux fichiers de même taille restent distincts', async () => {
    const { runner, files, requests, expire } = setup()
    const run = () => runner.run('duckdb', 'SELECT * FROM ventes', {}, false, undefined, files)
    await run()
    expire()
    await run()
    files.ventes = new File(['PAR1....PAR1'], 'privé.parquet')
    await run()
    const uploads = requests.filter((r) => r.parquet.action === 'store')
    expect(new Set(uploads.map((r) => r.parquet.id)).size).toBe(3)
    expect(requests.filter((r) => r.parquet.action === 'read')).toHaveLength(1)
    expect(uploads.map((r) => r.bytes)).toEqual([12, 12, 12])
  })
})

it('ne transmet un CSV qu’aux profils compatibles, sous un nom SQL et sans le nom original', async () => {
  const source = { ...makeCell('data', 'ventes', ''), delimited: 'csv' as const }
  const csvProfile = { ...profile, csvFiles: true as const }
  expect(compatibleProfiles([source], [profile, csvProfile])).toEqual([csvProfile])
  const csv = new File(['id\n73\n'], 'nom-prive.csv')
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const packet = await (init!.body as Blob).arrayBuffer()
    const offset = new DataView(packet).getUint32(0) + 4
    const text = new TextDecoder().decode(packet.slice(4, offset))
    expect(text).not.toContain('nom-prive')
    const metadata = JSON.parse(text)
    expect(metadata.files).toEqual([{ name: 'ventes', size: csv.size, format: 'csv' }])
    expect(packet.byteLength - offset).toBe(metadata.parquet.action === 'read' ? 0 : csv.size)
    return Response.json({ value: [{ id: 73 }], stdout: '' })
  })
  const run = (runner: IsolatedExecution) =>
    runner.run('duckdb', 'SELECT * FROM ventes', {}, false, undefined, { ventes: csv })
  await expect(run(new IsolatedExecution(profile, new HttpRunners(request)))).rejects.toThrow(/CSV/)
  expect(request).not.toHaveBeenCalled()
  const runner = new IsolatedExecution(csvProfile, new HttpRunners(request))
  await run(runner)
  await run(runner)
  expect(request).toHaveBeenCalledTimes(2)
})
