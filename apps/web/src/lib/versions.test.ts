import { describe, expect, it, vi } from 'vitest'
import { blank, makeCell } from './templates'
import { compareVersions, listVersions, restoredCopy } from './versions'

describe('Versions locales', () => {
  it('compare la couleur visible du carnet, y compris pour les anciens fichiers', () => {
    const saved = blank('Budget')
    expect(compareVersions(saved, { ...saved, cover: 'blue' })).toEqual([])
    expect(compareVersions(saved, { ...saved, cover: 'iris' })).toEqual([
      { cell: 'Couleur du carnet', change: 'Modifiée', before: 'Bleu', after: 'Iris' },
    ])
  })

  it('ne crée pas de base en consultant un historique vide', async () => {
    const open = vi.fn()
    vi.stubGlobal('indexedDB', { databases: async () => [], open })
    try {
      expect(await listVersions()).toEqual([])
      expect(open).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('ouvre un carnet indépendant en préservant ses liens sans les sorties et les secrets de session', () => {
    const data = makeCell('data', 'data_1', '[]')
    const saved = blank('Essai', [data, makeCell('python', 'total', 'len(data_1)', [data.id])])
    Object.assign(saved, { apiKey: 'privé', results: 'privé' })
    const copy = restoredCopy(saved)
    expect(copy.id).not.toBe(saved.id)
    expect(copy.cells).toEqual(saved.cells)
    expect(JSON.stringify(copy)).not.toContain('privé')
    copy.cells[0].source = '[{}]'
    expect(saved.cells[0].source).toBe('[]')
  })

  it('distingue ajout, suppression, renommage, liens et premier extrait réellement modifié', () => {
    const input = makeCell('data', 'table_1', '[]')
    const removed = makeCell('markdown', 'a_supprimer', 'note')
    const prefix = ' '.repeat(2_000)
    const code = makeCell('python', 'total', prefix + 'ancienne_valeur', [input.id])
    const saved = blank('Titre', [input, removed, code])
    const next = blank('Nouveau titre', [
      input,
      makeCell('markdown', 'note', 'note'),
      { ...code, source: prefix + 'nouvelle_valeur', dependsOn: [], name: 'nombre' },
    ])
    expect(compareVersions(saved, saved)).toEqual([])
    const differences = compareVersions(saved, next)
    expect(differences.map((c) => c.change)).toEqual([
      'Renommé',
      'Supprimée',
      'Ajoutée',
      'Renommée',
      'Entrées',
      'Contenu modifié',
    ])
    expect(differences.at(-1)?.before).toContain('ancienne_valeur')
    expect(differences.at(-1)?.after).toContain('nouvelle_valeur')
    expect(differences.at(-1)?.after?.length).toBeLessThan(125)
  })
})
