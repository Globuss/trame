import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import { compareVersions } from './compareVersions'

vi.mock('@/lake/storage', () => ({ lake: { read: vi.fn() } }))
const snapshots = [
  { version: 5, at: '2026-03-05T00:00:00.000Z', changed: 1 },
  { version: 4, at: '2026-03-04T00:00:00.000Z', changed: 50000 },
  { version: 1, at: '2026-03-01T00:00:00.000Z' },
]
const table: LakeResult = {
  columns: ['montant'],
  total: 100000,
  version: 4,
  versions: [5, 4, 1],
  snapshots,
  rows: [{ montant: 150 }],
}
const row = { nb: 50000, champ: 'montant', avant: '9007199254740993', apres: '0' }
const read = vi.mocked(lake.read)

beforeEach(() => read.mockReset())

describe('Comparaison de deux versions adjacentes', () => {
  it('lit le seul instantané modifié et conserve la précision des grands nombres', async () => {
    read.mockResolvedValue({ ...table, rows: [row] })
    await expect(compareVersions('liaison', 'table', table)).resolves.toEqual({
      count: 50000,
      column: 'montant',
      before: '9007199254740993',
      after: '0',
      previous: 1,
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(
      'liaison',
      4,
      expect.stringContaining("ducklake_table_deletions('lac', 'main', 'donnees', 4, 4)"),
      'table',
    )
    expect(read.mock.calls[0][2]).toContain("ducklake_table_insertions('lac', 'main', 'donnees', 4, 4)")
  })

  it('distingue le texte vide et les codes contenant des zéros initiaux', async () => {
    read.mockResolvedValue({ ...table, rows: [{ ...row, avant: '', apres: '00042' }] })
    await expect(compareVersions('x', 'id', table)).resolves.toMatchObject({
      before: 'Chaîne vide',
      after: '00042',
    })
  })

  it('distingue un NULL SQL du texte null', async () => {
    read.mockResolvedValue({ ...table, rows: [{ ...row, avant: null, apres: 'null' }] })
    await expect(compareVersions('x', 'id', table)).resolves.toMatchObject({
      before: 'Valeur manquante (NULL)',
      after: 'null',
    })
  })

  it('refuse la première version et les identifiants invalides avant la requête', async () => {
    await expect(compareVersions('x', 'id', { ...table, version: 1 })).rejects.toThrow('première')
    await expect(
      compareVersions('x', 'id', { ...table, version: -1, versions: [-1, 1] }),
    ).rejects.toThrow('invalide')
    expect(read).not.toHaveBeenCalled()
  })

  it('refuse une version sans reçu de remplacement ou une collision avec le flux', async () => {
    for (const metadata of [undefined, snapshots.map(({ version, at }) => ({ version, at }))]) {
      await expect(compareVersions('x', 'id', { ...table, snapshots: metadata })).rejects.toThrow(
        'Remplacer une valeur',
      )
    }
    for (const column of ['ROWID', 'Change_Type', 'snapshot_id']) {
      await expect(
        compareVersions('x', 'id', { ...table, columns: [...table.columns, column] }),
      ).rejects.toThrow('réservé')
    }
    expect(read).not.toHaveBeenCalled()
  })

  it.each([
    { ...table, rows: [] },
    { ...table, version: 5, rows: [row] },
    { ...table, rows: [row, row] },
    { ...table, rows: [row], snapshots: undefined },
    { ...table, rows: [row], snapshots: snapshots.map((s) => ({ ...s, changed: 2 })) },
    { ...table, rows: [{ ...row, nb: 49999 }] },
    { ...table, rows: [{ ...row, nb: 200000 }] },
    { ...table, rows: [{ ...row, champ: 'inconnu' }] },
    { ...table, rows: [{ ...row, avant: undefined }] },
    { ...table, rows: [{ ...row, avant: row.apres }] },
  ])('refuse une modification incohérente %#', async (result) => {
    read.mockResolvedValue(result)
    await expect(compareVersions('x', 'id', table)).rejects.toThrow('vérifier le détail')
  })

  it('écarte les flux mixtes, incomplets ou hétérogènes directement dans DuckDB', async () => {
    read.mockResolvedValue({ ...table, rows: [row] })
    await compareVersions('x', 'id', table)
    const sql = read.mock.calls[0][2]!
    const pre = "(4, 1, 'update_preimage', 10, NULL), (4, 2, 'update_preimage', 20, NULL)"
    const post = "(4, 1, 'update_postimage', 10, 'A'), (4, 2, 'update_postimage', 20, 'A')"
    const valid = pre + ', ' + post
    const cases = [
      valid,
      valid + ", (4, 3, 'insert', 30, 'A')",
      valid + ", (4, 1, 'delete', 10, 'A')",
      pre,
      valid.replace("2, 'update_postimage'", "3, 'update_postimage'"),
      valid.replace('20, NULL', "20, 'B'"),
      valid.replace("20, 'A'", "20, 'B'"),
      valid.replace("20, 'A'", "30, 'A'"),
      pre + ", (4, 1, 'update_postimage', 20, 'A'), (4, 2, 'update_postimage', 10, 'A')",
      valid.replace("20, 'A'", '20, NULL'),
    ]
    // Le moteur Wasm exécute la requête du carnet sur des flux synthétiques.
    const query = cases.map((values, i) => {
      const source = '(VALUES ' + values + ') flux(snapshot_id, rowid, change_type, nb, montant)'
      const report = sql.replace(
        /^WITH flux AS \([\s\S]*?\), bilan AS /,
        'WITH flux AS (SELECT * FROM ' + source + '), bilan AS ',
      )
      return 'SELECT ' + i + ' AS cas, * FROM (' + report + ')'
    })
    vi.stubGlobal('Worker', DuckWorker)
    try {
      const { value } = await runDuckDB(query.join(' UNION ALL '), {})
      expect(value).toEqual([{ cas: 0, nb: 2, champ: 'montant', avant: null, apres: 'A' }])
    } finally {
      vi.unstubAllGlobals()
    }
  }, 15000)
})
