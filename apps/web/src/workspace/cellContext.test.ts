import { describe, it, expect } from 'vitest'
import { applyCommand, openNotebook } from '@trame/domain'
import { blank, makeCell } from '@/lib/templates'
import { createCellContext } from './cellContext'

function notebook() {
  const table = makeCell('data', 'ventes', '[{"montant":42}]')
  const query = makeCell('sql', 'total', 'SELECT * FROM ventes', [table.id])
  const text = makeCell('markdown', 'resume', '{{total}}')
  const independent = makeCell('python', 'nombre', '1')
  return openNotebook(JSON.stringify(blank('Rapport', [table, query, text, independent]))).notebook
}

describe('Limiter le rendu aux cellules concernées', () => {
  it('actualise les suggestions après le passage en vue sans propager son texte SQL', () => {
    const doc = notebook()
    const select = createCellContext()
    const query = doc.cells[1]
    const table = applyCommand(doc, {
      type: 'update',
      id: query.id,
      patch: { engine: 'duckdb' },
    }).notebook
    const before = select(table)
    const view = applyCommand(table, {
      type: 'update',
      id: query.id,
      patch: { view: true },
    }).notebook
    expect(select(view)).not.toBe(before)
    expect(select(view).links.byId.get(query.id)).toMatchObject({ view: true, source: '' })
  })

  it('conserve le graphe et les 499 lignes intactes à chaque saisie SQL', () => {
    const input = notebook()
    for (let i = input.cells.length; i < 500; i++)
      input.cells.push(makeCell('markdown', 'note_' + i, 'Note ' + i))
    const { notebook: doc } = openNotebook(JSON.stringify(input))
    const select = createCellContext()
    const before = select(doc)
    const query = doc.cells[1]
    const { notebook: next } = applyCommand(doc, {
      type: 'update',
      id: query.id,
      patch: { source: query.source + ' LIMIT 5' },
    })
    expect(select(next)).toBe(before)
    expect(next.cells.filter((cell, i) => cell === doc.cells[i])).toHaveLength(499)
    expect(before.doc.cells[0].source).toBe('')
    expect(before.doc.cells[1].source).toBe('')
  })

  it('conserve les sorties visibles d’une ligne indépendante, actualise les entrées et les notes', () => {
    const doc = notebook()
    const [table, query, text, independent] = doc.cells
    const { visibleResults } = createCellContext()(doc)
    const one = { value: 1, ms: 1, stdout: '' }
    const before = { [table.id]: one, [independent.id]: one }
    const after = { ...before, [table.id]: { ...one, stale: true } }
    const row = visibleResults(independent, before, false)
    const consumer = visibleResults(query, before, false)
    expect(visibleResults(independent, after, false)).toBe(row)
    expect(visibleResults(query, after, false)).not.toBe(consumer)
    expect(visibleResults(query, after, false)[table.id].stale).toBe(true)
    expect(visibleResults(text, after, false)).toBe(after)
    expect(visibleResults(independent, after, true)).toBe(after)
    expect(visibleResults(query, {}, false)).toEqual({})
  })

  it('actualise le sommaire des dépendances après un renommage, un déplacement ou une déliaison', () => {
    const doc = notebook()
    const select = createCellContext()
    const initial = select(doc)
    const [table, query] = doc.cells
    const renamed = applyCommand(doc, {
      type: 'update',
      id: table.id,
      patch: { name: 'ventes_2026' },
    }).notebook
    const updated = select(renamed)
    expect(updated).not.toBe(initial)
    expect(updated.links.byId.get(table.id)?.name).toBe('ventes_2026')
    const moved = applyCommand(renamed, { type: 'move', id: table.id, index: 1 }).notebook
    expect(select(moved).doc.cells[0].id).toBe(query.id)
    const unlinked = applyCommand(moved, {
      type: 'update',
      id: query.id,
      patch: { dependsOn: [] },
    }).notebook
    expect(select(unlinked).links.consumers.has(table.id)).toBe(false)
  })

  it('rend immédiatement une nouvelle valeur de paramètre citée dans le texte', () => {
    const source = (value: number) => JSON.stringify({ label: 'Seuil', kind: 'number', value })
    const p = makeCell('parameter', 'seuil', source(42))
    const doc = blank('Seuil', [p])
    const select = createCellContext()
    expect(select(doc).doc.cells[0].source).toBe(source(42))
    const next = applyCommand(doc, {
      type: 'update',
      id: p.id,
      patch: { source: source(0) },
    }).notebook
    expect(select(next).doc.cells[0].source).toBe(source(0))
  })
})

it('propage les désactivations au contexte partagé de l’éditeur', () => {
  const doc = notebook()
  const select = createCellContext()
  const initial = select(doc)
  const after = applyCommand(doc, {
    type: 'update',
    id: doc.cells[0].id,
    patch: { disabled: true },
  }).notebook
  expect(select(after)).not.toBe(initial)
  expect(select(after).doc.cells[0].disabled).toBe(true)
})
