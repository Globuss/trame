import { describe, expect, it, vi } from 'vitest'
import { MAX_INPUTS } from '@trame/execution-contract'
import type { Calculation, RunnerProfile } from '../application/execution'
import { encode } from './encode'
import { HttpRunners } from './http'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['rust'],
  timeoutMs: 30000,
  memoryMiB: 768,
  maxFileMiB: 0,
  cpus: 1,
}

function calculation(inputs: Calculation['inputs']): Calculation {
  return { language: 'rust', source: 'json!({"équipe": "Lyon"})', inputs, files: {} }
}

describe('Encodage progressif des entrées Podman', () => {
  it('encode la projection SQL et le code consommateur séparément sans réexpédier le lot', async () => {
    const source = 'SELECT nom FROM clients'
    const inputs = { seuil: [{ value: 15 }] }
    const request: Calculation = {
      language: 'python',
      source: 'actifs.count("*").fetchone()[0]',
      inputs: { taux: 2 },
      files: { clients: new File(['nom\nAda\n'], 'privé.csv') },
      relation: { name: 'actifs', source, inputs },
      parquet: { id: crypto.randomUUID(), action: 'read' },
    }
    const data = await (await encode(profile, request, new AbortController().signal)).arrayBuffer()
    expect(new DataView(data).getUint32(0)).toBe(data.byteLength - 4)
    const metadata = new TextDecoder().decode(data.slice(4))
    expect(metadata).not.toMatch(/Ada|privé/)
    expect(JSON.parse(metadata)).toMatchObject({
      files: [{ name: 'clients', format: 'csv', size: 8 }],
      relation: request.relation,
      inputs: request.inputs,
      source: request.source,
    })
  })
  it('sérialise chaque dépendance une seule fois et préserve le JSON en UTF-8', async () => {
    const toJSON = vi.fn(() => [{ ville: 'Séoul', notes: 'ligne\n"2"' }])
    const request = calculation({ lignes: { toJSON }, seuil: 10, vide: null })
    const body = await encode(profile, request, new AbortController().signal)
    const data = await body.arrayBuffer()
    expect(new DataView(data).getUint32(0)).toBe(data.byteLength - 4)
    expect(JSON.parse(new TextDecoder().decode(data.slice(4)))).toEqual({
      profile: profile.id,
      version: profile.version,
      language: 'rust',
      source: request.source,
      inputs: { lignes: [{ ville: 'Séoul', notes: 'ligne\n"2"' }], seuil: 10, vide: null },
      files: [],
    })
    expect(toJSON).toHaveBeenCalledTimes(1)
  })

  it('compte la ponctuation et chaque octet UTF-8 dans le budget cumulé', async () => {
    const signal = new AbortController().signal
    const overhead = JSON.stringify({ a: '', b: '' }).length
    const a = 'é'.repeat(1024 ** 2)
    const b = 'x'.repeat(MAX_INPUTS - overhead - a.length * 2)
    await expect(encode(profile, calculation({ a, b }), signal)).resolves.toBeInstanceOf(Blob)
    await expect(encode(profile, calculation({ a, b: b + 'x' }), signal)).rejects.toThrow(/8 Mio/)
  })

  it('permet un arrêt entre deux tables sans sérialiser la suivante ni contacter le serveur', async () => {
    const controller = new AbortController()
    const fetch = vi.fn<typeof globalThis.fetch>()
    const toJSON = vi.fn(() => [2])
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    const first = {
      toJSON: () => {
        clock.mockReturnValue(20)
        return [1]
      },
    }
    try {
      const request = calculation({ premiere: first, suivante: { toJSON } })
      const pending = new HttpRunners(fetch).execute(profile, request, controller.signal)
      controller.abort()
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      expect(toJSON).not.toHaveBeenCalled()
      expect(fetch).not.toHaveBeenCalled()
    } finally {
      clock.mockRestore()
    }
  })
})
