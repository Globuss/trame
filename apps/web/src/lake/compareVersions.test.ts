import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import { compareVersions } from './compareVersions'

vi.mock('@/lake/storage', () => ({ lake: { read: vi.fn() } }))
const table: LakeResult = {
  columns: ['montant'],
  total: 100000,
  version: 4,
  versions: [5, 4, 1],
  rows: [{ montant: 150 }],
}
const row = { nb: 50000, champ: 'montant', avant: '9007199254740993', apres: '0' }
const read = vi.mocked(lake.read)

beforeEach(() => read.mockReset())

describe('Comparaison de deux versions adjacentes', () => {
  it('lit le seul instantané modifié et conserve la précision des valeurs JSON', async () => {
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
      expect.stringContaining("lac.table_changes('donnees', 4, 4)"),
      'table',
    )
  })

  it('distingue le texte vide et les codes contenant des zéros initiaux', async () => {
    read.mockResolvedValue({ ...table, rows: [{ ...row, avant: '""', apres: '"00042"' }] })
    await expect(compareVersions('x', 'id', table)).resolves.toMatchObject({
      before: 'Chaîne vide',
      after: '00042',
    })
  })

  it('refuse la première version et les identifiants invalides avant la requête', async () => {
    await expect(compareVersions('x', 'id', { ...table, version: 1 })).rejects.toThrow('première')
    await expect(
      compareVersions('x', 'id', { ...table, version: -1, versions: [-1, 1] }),
    ).rejects.toThrow('invalide')
    expect(read).not.toHaveBeenCalled()
  })

  it.each([
    { ...table, rows: [] },
    { ...table, version: 5, rows: [row] },
    { ...table, rows: [row, row] },
    { ...table, rows: [{ ...row, nb: 200000 }] },
    { ...table, rows: [{ ...row, champ: 'inconnu' }] },
    { ...table, rows: [{ ...row, avant: null }] },
  ])('refuse une modification incohérente %#', async (result) => {
    read.mockResolvedValue(result)
    await expect(compareVersions('x', 'id', table)).rejects.toThrow('vérifier le détail')
  })
})
