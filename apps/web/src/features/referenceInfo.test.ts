import { describe, it, expect } from 'vitest'
import { blank, makeCell } from '@/lib/templates'
import { linkedSymbols, referenceInfo } from './referenceInfo'

describe('Origine des références dans le code', () => {
  const input = makeCell('data', 'panier', '[]')
  const python = makeCell('python', 'tarifs', 'def prix(qte): return qte * 3')
  const unrelated = makeCell('sql', 'local', 'SELECT 3')
  const caller = makeCell('typescript', 'facture', 'tarif(panier.length)', [python.id, input.id])
  caller.bindings = [{ cellId: python.id, name: 'prix', alias: 'tarif' }]
  const doc = blank('Commerce', [input, python, unrelated, caller])
  const [value, fn] = linkedSymbols(caller, doc.cells)
  const outputs = {
    [input.id]: { revision: 4, value: 'données privées', stdout: '', ms: 3 },
    [python.id]: {
      revision: 2,
      value: null,
      stdout: '',
      ms: 10,
      functions: [{ name: 'prix', signature: 'prix(qte)', documentation: 'contenu privé' }],
    },
  }
  it('ne transmet que les symboles liés et résout les alias vers la définition', () => {
    expect(linkedSymbols(caller, doc.cells)).toEqual([
      { token: 'panier', kind: 'value', cellId: input.id },
      { token: 'tarif', kind: 'function', cellId: python.id },
    ])
    const info = referenceInfo({ doc, cell: caller, outputs }, { symbol: fn, from: 0, to: 5 })
    expect(info).toEqual({
      kind: 'Fonction',
      name: 'prix',
      origin: 'Cellule 2 « tarifs » (Python)',
      signature: 'prix(qte)',
      version: 'v2',
    })
    expect(JSON.stringify(info)).not.toContain('privé')
    expect(linkedSymbols({ ...caller, dependsOn: [], bindings: [] }, doc.cells)).toEqual([])
  })
  it('distingue la version choisie de la version courante, sans afficher la valeur', () => {
    const context = { doc, cell: caller, outputs }
    const range = { symbol: value, from: 0, to: 6 }
    expect(referenceInfo(context, range)?.version).toBe('v4')
    const pinned = referenceInfo(context, { ...range, revision: 1 })
    expect(pinned).toMatchObject({
      name: 'panier',
      origin: 'Cellule 1 (Données)',
      version: 'version choisie v1',
    })
    expect(JSON.stringify(pinned)).not.toContain('privé')
  })
  it('omet la signature obsolète et distingue les cellules désactivées', () => {
    const context = {
      doc,
      cell: caller,
      outputs: { [python.id]: { ...outputs[python.id], stale: true } },
    }
    expect(referenceInfo(context, { symbol: fn, from: 0, to: 5 })).toMatchObject({
      signature: undefined,
      version: 'à relancer',
    })
    const paused = blank('Test', [{ ...input, disabled: true }])
    expect(
      referenceInfo({ doc: paused, cell: caller }, { symbol: value, from: 0, to: 6 })?.version,
    ).toBe('désactivée')
  })
  it('propose aux notes les sorties du document sans les lier au graphe de calcul', () => {
    const note = makeCell('markdown', 'intro', '{{panier.length}}')
    const symbols = linkedSymbols(note, [...doc.cells, note])
    expect(symbols.map((s) => s.token)).toEqual(['panier', 'tarifs', 'local', 'facture'])
    expect(note.dependsOn).toEqual([])
  })
})
