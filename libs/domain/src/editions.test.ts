import { describe, expect, it } from 'vitest'
import {
  applyCommand,
  defaultParameter,
  parameterKinds,
  parseNotebook,
  parseParameter,
  planExecution,
  serializeNotebook,
  type CellType,
  type Notebook,
  type Parameter,
} from './index'

const parameter = JSON.stringify({ ...defaultParameter('number', 'Seuil de marge'), value: 15 })

function report(): Notebook {
  return {
    id: 'marges',
    schemaVersion: 1,
    title: 'Marges mensuelles',
    updatedAt: '2026-03-01T10:00:00Z',
    cells: [
      { id: 'm', name: 'note', type: 'markdown', source: 'Seuil {{seuil}}', dependsOn: [] },
      { id: 'p', name: 'seuil', type: 'parameter', source: parameter, dependsOn: [] },
      { id: 'd', name: 'ventes', type: 'data', source: '[{"prix":20}]', dependsOn: [] },
      { id: 'a', name: 'analyse', type: 'python', source: 'ventes', dependsOn: ['p', 'd'] },
      { id: 'b', name: 'bilan', type: 'sql', source: 'SELECT * FROM analyse', dependsOn: ['a'] },
      {
        id: 'c',
        name: 'courbe',
        type: 'chart',
        source: '{"x":"nom","y":"prix","kind":"bar","title":"Ventes","unit":"€","compare":""}',
        dependsOn: ['b'],
      },
    ],
  }
}

describe('Valider les paramètres avant tout calcul', () => {
  it('conserve les six types de contrôles, y compris les valeurs fausses et le texte vide', () => {
    const kinds = Object.keys(parameterKinds) as Parameter['kind'][]
    expect(kinds.sort()).toEqual(['checkbox', 'date', 'number', 'range', 'select', 'text'])
    for (const kind of kinds) {
      const expected = defaultParameter(kind, 'Test')
      const doc = report()
      doc.cells[1].source = JSON.stringify(expected)
      const saved = parseNotebook(serializeNotebook(doc))
      expect(parseParameter(saved.cells[1].source)).toEqual(expected)
      expect(planExecution(saved, 'p')).toEqual(['p'])
    }
  })

  it('accepte les pas décimaux et les bornes incluses, ainsi que le 29 février en année bissextile', () => {
    const range = { ...defaultParameter('range'), min: -0.5, max: 0.5, step: 0.1 }
    for (const value of [-0.5, 0.3, 0.5]) {
      expect(parseParameter(JSON.stringify({ ...range, value })).value).toBe(value)
    }
    const leap = { ...defaultParameter('date'), value: '2024-02-29' }
    expect(parseParameter(JSON.stringify(leap))).toEqual(leap)
  })

  it('refuse les configurations incohérentes à l’import et à la modification', () => {
    const select = defaultParameter('select')
    const range = defaultParameter('range')
    const invalid = [
      '{',
      '{"label":"Montant","kind":"number","value":1e999}',
      ...[
        { ...defaultParameter(), kind: 'constructor' },
        { ...defaultParameter(), label: '  ' },
        { ...defaultParameter(), label: 'a'.repeat(121) },
        { ...defaultParameter(), value: '15' },
        { ...defaultParameter(), options: {} },
        { ...defaultParameter('checkbox'), value: 0 },
        { ...defaultParameter('text'), value: 'x'.repeat(4001) },
        { ...defaultParameter('date'), value: '2026-02-29' },
        { ...defaultParameter('date'), value: '2026-2-2' },
        { ...select, options: ['A', 'A'] },
        { ...select, options: ['A', ' '] },
        { ...select, options: ['A', 2] },
        { ...select, options: ['B'] },
        { ...select, options: ['A', 'x'.repeat(121)] },
        { ...select, options: ['A', ...Array.from({ length: 100 }, (_, i) => String(i))] },
        { ...range, step: 0 },
        { ...range, min: 100 },
        { ...range, max: 49 },
        { ...range, min: 51 },
        { ...range, step: 3 },
        { ...range, min: null },
      ].map((value) => JSON.stringify(value)),
    ]
    const doc = report()
    for (const source of invalid) {
      expect(() => parseParameter(source)).toThrow()
      expect(() => applyCommand(doc, { type: 'update', id: 'p', patch: { source } })).toThrow()
      const corrupt = report()
      corrupt.cells[1].source = source
      expect(() => parseNotebook(JSON.stringify(corrupt))).toThrow()
    }
    expect(doc).toEqual(report())
  })

  it('empêche de masquer un calcul dans les entrées d’un paramètre', () => {
    const doc = report()
    doc.cells[1].dependsOn = ['d']
    expect(() => planExecution(doc, 'p')).toThrow(/paramètre/)
    expect(() => parseNotebook(JSON.stringify(doc))).toThrow(/paramètre/)
    expect(() =>
      applyCommand(report(), { type: 'update', id: 'p', patch: { dependsOn: ['d'] } }),
    ).toThrow(/paramètre/)
  })
})

describe('Convertir une cellule existante', () => {
  it('préserve son identité et ses consommateurs, détache les anciens liens et invalide toute la chaîne en aval', () => {
    const doc = report()
    const { notebook, event } = applyCommand(doc, {
      type: 'convert',
      id: 'a',
      to: 'javascript',
      source: 'ventes.slice(0, 3)',
      dependsOn: ['d'],
    })
    expect(notebook.cells[3]).toEqual({
      id: 'a',
      name: 'analyse',
      type: 'javascript',
      source: 'ventes.slice(0, 3)',
      dependsOn: ['d'],
    })
    expect(event).toMatchObject({ type: 'convert', cellId: 'a', invalidated: ['a', 'b', 'c'] })
    expect(planExecution(notebook, 'c')).toEqual(['d', 'a', 'b', 'c'])
    expect(doc).toEqual(report())
  })

  it('refuse une conversion qui rendrait le graphe invalide et conserve tout le carnet', () => {
    const doc = report()
    const cases: [CellType, string[], string][] = [
      ['markdown', [], 'Texte sans sortie'],
      ['parameter', ['d'], parameter],
      ['parameter', [], '{}'],
      ['data', ['p'], '[]'],
      ['chart', ['d', 'p'], doc.cells[5].source],
      ['javascript', ['b'], 'bilan'],
      ['typescript', ['m'], 'note'],
      ['sql', ['absent'], 'SELECT 1'],
      ['python', ['p', 'p'], 'seuil'],
    ]
    for (const [to, dependsOn, source] of cases) {
      expect(() => applyCommand(doc, { type: 'convert', id: 'a', to, source, dependsOn })).toThrow()
    }
    expect(doc).toEqual(report())
  })
})

describe('Remplacer plusieurs sources en une opération', () => {
  it('déduplique les cellules affectées sans placer leur texte dans l’événement', () => {
    const doc = report()
    const changes = [
      { id: 'm', source: 'Confidentiel' },
      { id: 'a', source: 'ventes[:1]' },
      { id: 'b', source: 'SELECT prix FROM analyse' },
    ]
    const { notebook, event } = applyCommand(doc, { type: 'replace', changes })
    expect(notebook.cells.filter((c) => ['m', 'a', 'b'].includes(c.id)).map((c) => c.source)).toEqual(
      changes.map((c) => c.source),
    )
    expect(event.invalidated.slice().sort()).toEqual(['a', 'b', 'c', 'm'])
    expect(JSON.stringify(event)).not.toMatch(/Confidentiel|ventes|SELECT/)
    expect(doc).toEqual(report())
  })
  it('annule tous les changements si la dernière cible est protégée, absente ou trop volumineuse', () => {
    const doc = report()
    for (const id of ['p', 'd', 'c', 'absent', 'b']) {
      const changes = [
        { id: 'a', source: 'modification autorisée' },
        { id, source: id === 'b' ? 'é'.repeat(1024 * 1024 + 1) : 'interdit' },
      ]
      expect(() => applyCommand(doc, { type: 'replace', changes })).toThrow()
      expect(doc).toEqual(report())
    }
  })
})
