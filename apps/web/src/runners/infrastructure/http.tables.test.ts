import { afterEach, describe, expect, it, vi } from 'vitest'
import { lake } from '@/lake/storage'
import type { TableSchema, TableTransfer } from '@trame/execution-contract'
import { IsolatedExecution, type RunnerProfile } from '../application/execution'
import { HttpRunners } from './http'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['duckdb', 'python'],
  capabilities: { python: { interactive: false, inspection: false, completion: false, parquet: true } },
  materializeViews: true,
  csvFiles: true,
  timeoutMs: 30000,
  memoryMiB: 768,
  maxFileMiB: 512,
  cpus: 1,
}

const schema: TableSchema = {
  format: 'duckdb',
  columns: [{ name: 'prix', type: 'DECIMAL(18,2)' }],
}
const transfer: TableTransfer = { name: 'ventes', rows: 125000, bytes: 3012345, schema }
const relation = { name: 'ventes', inputs: {}, source: 'SELECT prix FROM commandes' }
const total = 'ventes.count("*").fetchone()[0]'

function runner(response: unknown) {
  return new IsolatedExecution(profile, new HttpRunners(async () => Response.json(response)))
}

describe('Métadonnées des tables et transferts Podman', () => {
  it('conserve le schéma d’un aperçu CSV, d’une vue tronquée et d’un résultat vide', async () => {
    const sample = { stdout: '', value: [{ prix: 1 }], schema }
    const files = { ventes: new File(['prix\n1'], 'local.csv') }
    const read = 'SELECT * FROM ventes'
    await expect(runner(sample).run('duckdb', read, {}, false, undefined, files)).resolves.toEqual(
      sample,
    )
    const preview = { ...sample, truncated: true }
    await expect(
      runner(preview).run('duckdb', read, {}, false, undefined, files, true),
    ).resolves.toEqual(preview)
    const empty = { ...sample, value: [] }
    await expect(runner(empty).run('duckdb', read, {})).resolves.toEqual(empty)
  })

  it('respecte l’ordre SQL malgré les propriétés numériques réordonnées en JSON', async () => {
    const result = {
      stdout: '',
      value: [{ prix: 9, '2': 'a' }],
      schema: { ...schema, columns: [...schema.columns, { name: '2', type: 'VARCHAR' }] },
    }
    await expect(runner(result).run('duckdb', relation.source, {})).resolves.toEqual(result)
    const limited = { ...result, schema: { ...schema, truncated: true } }
    await expect(runner(limited).run('duckdb', relation.source, {})).resolves.toEqual(limited)
  })

  it.each([
    { ...schema, format: 'arrow' },
    { ...schema, columns: [{ name: 'autre', type: 'INT' }] },
    { ...schema, columns: [{ name: 'prix', type: 'INT', sample: 'privé' }] },
    { ...schema, path: 'privé' },
    null,
  ])('refuse un schéma de sortie SQL incompatible ou mal formé (%#)', async (invalid) => {
    const result = { stdout: '', value: [{ prix: 1 }], schema: invalid }
    await expect(runner(result).run('duckdb', relation.source, {})).rejects.toThrow(
      /^Schéma DuckDB inattendu ou invalide\.$/,
    )
  })

  it('distingue le reçu de la vue du résultat Python et reste compatible sans reçu', async () => {
    const output = { value: 125000, stdout: '' }
    for (const result of [output, { ...output, transfer }]) {
      await expect(runner(result).runWithRelation!(total, {}, relation, {})).resolves.toEqual(result)
    }
    const legacy = { value: [{ prix: 1 }], stdout: '' }
    await expect(runner(legacy).run('duckdb', relation.source, {})).resolves.toEqual(legacy)
  })

  it.each([
    { ...transfer, name: 'autre' },
    { ...transfer, rows: -1 },
    { ...transfer, schema: { ...schema, format: 'arrow' } },
    { ...transfer, path: 'privé' },
    null,
  ])('refuse un reçu altéré ou sans rapport avec la vue demandée (%#)', async (invalid) => {
    const output = { value: 125000, stdout: '', transfer: invalid }
    await expect(runner(output).runWithRelation!(total, {}, relation, {})).rejects.toThrow(
      /^Reçu de transfert inattendu ou invalide\.$/,
    )
  })

  it('refuse un reçu non sollicité ou un schéma SQL attribué à Python', async () => {
    const output = { value: [{ prix: 1 }], stdout: '' }
    await expect(runner({ ...output, transfer }).run('python', '1', {})).rejects.toThrow(
      /Reçu de transfert/,
    )
    await expect(runner({ ...output, transfer }).run('duckdb', relation.source, {})).rejects.toThrow(
      /Reçu de transfert/,
    )
    await expect(
      runner({ ...output, schema }).runWithRelation!(total, {}, relation, {}),
    ).rejects.toThrow(/Schéma DuckDB/)
  })
})

describe('Accès à une projection DuckLake', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function setup() {
    const binding = 'carnet-local/source'
    const id = crypto.randomUUID()
    const slot = 'trame:ducklake:1:' + binding
    const entries = new Map([[slot, id]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => entries.get(key) })
    const snapshot = { tableId: await lake.identity(binding), version: 3 }
    const view = { ...relation, lake: { binding, alias: 'commandes', ...snapshot } }
    const result = { value: 125000, stdout: '', transfer: { ...transfer, lake: snapshot } }
    const send = vi.fn<typeof fetch>(async () => Response.json(result))
    const runner = new IsolatedExecution(profile, new HttpRunners(send))
    const run = () => runner.runWithRelation!(total, { facteur: 2 }, view, {})
    return { snapshot, view, id, slot, entries, result, send, run, runner }
  }

  it('limite la clé au contrat HTTP et garde la liaison hors du réseau', async () => {
    const { snapshot, view, id, run, send, result } = await setup()
    const output = await run()
    expect(output).toEqual(result)
    expect(JSON.stringify({ view, output })).not.toContain(id)
    expect(send).toHaveBeenCalledOnce()
    const [url, options] = send.mock.calls[0]
    expect(url).toBe('/api/runners/run')
    expect(options).toMatchObject({ redirect: 'error', cache: 'no-store', mode: 'same-origin' })
    const raw = await (options!.body as Blob).arrayBuffer()
    expect(new DataView(raw).getUint32(0)).toBe(raw.byteLength - 4)
    const header = new TextDecoder().decode(raw.slice(4))
    expect(header).not.toContain(view.lake.binding)
    const { relation: projection, ...consumer } = JSON.parse(header)
    expect(projection).toEqual({ ...relation, lake: { ...snapshot, id, alias: 'commandes' } })
    expect(consumer).toEqual({
      source: total,
      language: 'python',
      inputs: { facteur: 2 },
      files: [],
      profile: profile.id,
      version: profile.version,
    })
  })

  it('vérifie la table avant l’envoi et avant publication', async () => {
    const { id, entries, slot, send, result, run } = await setup()
    entries.clear()
    await expect(run()).rejects.toThrow('Table absente')
    entries.set(slot, crypto.randomUUID())
    await expect(run()).rejects.toThrow('remplacée')
    expect(send).not.toHaveBeenCalled()
    entries.set(slot, id)
    send.mockImplementationOnce(async () => {
      entries.set(slot, crypto.randomUUID())
      return Response.json(result)
    })
    await expect(run()).rejects.toThrow('remplacée')
    expect(send).toHaveBeenCalledOnce()
  })

  it('exige un reçu identifiant exactement la table et la version demandées', async () => {
    const { snapshot, send, run, result } = await setup()
    for (const invalid of [
      undefined,
      transfer,
      { ...transfer, lake: { ...snapshot, version: 1 } },
      { ...transfer, lake: { ...snapshot, tableId: 'e'.repeat(64) } },
      { ...transfer, lake: { ...snapshot, id: crypto.randomUUID() } },
    ]) {
      send.mockResolvedValueOnce(Response.json({ ...result, transfer: invalid }))
      await expect(run()).rejects.toThrow(/Reçu de transfert/)
    }
    await expect(runner(result).runWithRelation!(total, {}, relation, {})).rejects.toThrow(
      /Reçu de transfert/,
    )
  })

  it('refuse toute pièce jointe, entrée SQL ou identifiant de table manquant', async () => {
    const { view, send, runner } = await setup()
    await expect(
      runner.runWithRelation!(total, {}, view, { autre: new File(['x\n1'], 'autre.csv') }),
    ).rejects.toThrow('sans fichier')
    await expect(
      runner.runWithRelation!(total, {}, { ...view, inputs: { autre: [{ n: 1 }] } }, {}),
    ).rejects.toThrow('sans fichier')
    await expect(
      runner.runWithRelation!(total, {}, { ...view, lake: { ...view.lake, tableId: '' } }, {}),
    ).rejects.toThrow('version')
    expect(send).not.toHaveBeenCalled()
  })
})
