import { describe, expect, it } from 'vitest'
import {
  applyCommand,
  disabledSources,
  openNotebook,
  parseNotebook,
  planExecution,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  type Notebook,
} from './index'

function notebook(): Notebook {
  return {
    schemaVersion: 1,
    id: 'suivi',
    title: 'Expéditions',
    updatedAt: '2026-01-01T00:00:00.000Z',
    cells: [
      { id: 'note', type: 'markdown', name: 'intro', source: 'Expéditions', dependsOn: [] },
      {
        id: 'rapport',
        type: 'typescript',
        name: 'rapport',
        source: 'total(stock)',
        dependsOn: ['tarifs', 'stock'],
        bindings: [{ cellId: 'tarifs', name: 'total', alias: 'total' }],
      },
      { id: 'tarifs', type: 'python', name: 'tarifs', source: 'def total(n): return n', dependsOn: [] },
      { id: 'stock', type: 'data', name: 'stock', source: '[{"n":3}]', dependsOn: [] },
      { id: 'graph', type: 'chart', name: 'graph', source: '', dependsOn: ['rapport'] },
      { id: 'autre', type: 'rust', name: 'autre', source: '42', dependsOn: [] },
    ],
  }
}

function toggle(doc: Notebook, id: string, disabled: true | undefined) {
  return applyCommand(doc, { type: 'update', id, patch: { disabled } })
}

describe('Désactiver une cellule sans perdre ses liaisons', () => {
  it('invalide les consommateurs de fonctions et leurs descendants, puis retire le champ à la réactivation', () => {
    const doc = notebook()
    const { notebook: paused, event } = toggle(doc, 'tarifs', true)
    expect(event.invalidated).toEqual(['tarifs', 'rapport', 'graph'])
    expect(disabledSources(doc).size).toBe(0)
    const causes = disabledSources(paused)
    expect([...causes.keys()]).toEqual(event.invalidated)
    expect(causes.get('graph')).toBe(paused.cells[2])
    expect(planExecution(paused)).toEqual(planExecution(doc))
    const resumed = toggle(paused, 'tarifs', undefined)
    expect(resumed.event.invalidated).toEqual(event.invalidated)
    expect(resumed.notebook.cells).toStrictEqual(doc.cells)
    expect(disabledSources(resumed.notebook).size).toBe(0)
  })

  it('privilégie la cause directe puis la première entrée déclarée, indépendamment de la mise en page', () => {
    const doc = notebook()
    for (const cell of doc.cells) if (cell.id !== 'autre' && cell.id !== 'graph') cell.disabled = true
    doc.cells.reverse()
    const causes = disabledSources(doc)
    expect(causes.get('note')?.id).toBe('note')
    expect(causes.get('graph')?.id).toBe('rapport')
    expect(causes.has('autre')).toBe(false)
    const resumed = toggle(doc, 'rapport', undefined).notebook
    expect(disabledSources(resumed).get('graph')?.id).toBe('tarifs')
    expect(disabledSources(toggle(resumed, 'tarifs', undefined).notebook).get('graph')?.id).toBe('stock')
  })

  it('conserve uniquement les désactivations explicites dans les carnets, modèles et applications', () => {
    const doc = toggle(notebook(), 'stock', true).notebook
    for (const save of [serializeNotebook, serializeTemplate, serializeApplication]) {
      const restored = openNotebook(save(doc)).notebook
      expect(restored.cells.filter((c) => c.disabled).map((c) => c.id)).toEqual(['stock'])
      expect(disabledSources(restored).get('graph')?.id).toBe('stock')
    }
  })

  it('conserve la détection des cycles même quand un maillon est désactivé', () => {
    const doc = notebook()
    doc.cells[2].disabled = true
    doc.cells[2].dependsOn = ['rapport']
    expect(() => disabledSources(doc)).toThrow(/Cycle/)
    expect(() => serializeNotebook(doc)).toThrow(/Cycle/)
  })

  it.each([false, null, 'true', 1])(
    'rejette un état ambigu à l’import et à la modification (%j)',
    (value) => {
      const doc = notebook()
      const disabled = value as unknown as true
      expect(() => toggle(doc, 'note', disabled)).toThrow(/désactivation/)
      doc.cells[0].disabled = disabled
      expect(() => parseNotebook(JSON.stringify(doc))).toThrow(/désactivation/)
    },
  )
})
