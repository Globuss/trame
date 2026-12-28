import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseNotebook, planExecution, serializeNotebook } from '@trame/domain'
import { chartConfig } from '@/lib/cellRuntime'
import { NotebookReview } from './NotebookReview'
import { notebookPrompt, parseProposal, sampleNotebook } from './notebookProposal'

const sql = { type: 'sql', name: 'bilan', source: 'SELECT 1 AS total', dependsOn: [] }
const raw = (cells: unknown[]) => JSON.stringify({ title: 'Carnet', cells })

describe('Préparer un carnet sans exécution', () => {
  it('vérifie les paramètres proposés et leurs liens avant la création', () => {
    const source = { kind: 'range', label: 'Seuil', value: 48, min: 0, max: 120, step: 1 }
    const param = { type: 'parameter', name: 'seuil', source, dependsOn: [] }
    const doc = parseProposal(
      raw([param, { ...sql, source: 'SELECT value FROM seuil', dependsOn: ['seuil'] }]),
    )
    expect(planExecution(doc)).toEqual(['seuil', 'bilan'])
    expect(JSON.parse(doc.cells[0].source)).toEqual(source)
    expect(() => parseProposal(raw([{ ...param, source: { ...source, value: 130 } }]))).toThrow()
  })
  it('montre le contenu sous forme de texte et réserve la création aux propositions valides', () => {
    function render(source: string) {
      return renderToStaticMarkup(
        createElement(NotebookReview, {
          source,
          running: false,
          onChange: () => {},
          onCreate: () => {
            throw new Error('Ouverture automatique')
          },
        }),
      )
    }
    const invalid = render('{"title":"Cassé"}')
    expect(invalid).toContain('role="alert"')
    expect(invalid).toContain('Vérifier le carnet')
    expect(invalid).not.toContain('Créer le carnet')
    const valid = render(
      raw([
        { ...sql, type: 'markdown', name: 'note', source: '<script>texte</script>' },
        { ...sql, engine: 'duckdb' },
        { ...sql, type: 'python', name: 'somme', source: 'len(bilan)', dependsOn: ['bilan'] },
      ]),
    )
    expect(valid).not.toContain('<script>')
    expect(valid).toContain('&lt;script&gt;texte&lt;/script&gt;')
    expect(valid).toContain('Utilise bilan')
    expect(valid).toContain('DuckDB')
    expect(valid).toContain('len(bilan)')
    expect(valid).toContain('Créer le carnet')
  })
  it('valide le même exemple en mode manuel et connecté et préserve le graphe', () => {
    const source = JSON.stringify(sampleNotebook)
    const prompt = notebookPrompt('Compare les ventes.')
    expect(prompt).toContain(source)
    expect(prompt).toContain('SQLite par défaut')
    expect(prompt).toContain('"engine":"duckdb"')
    expect(prompt).toContain('import numpy as np')
    expect(prompt).toContain('import pandas as pd')
    expect(prompt).toContain('indicator')
    const doc = parseProposal('```json\n' + source + '\n```')
    expect(planExecution(doc)).toEqual(['ventes', 'bilan', 'evolution'])
    expect(JSON.parse(doc.cells[1].source)).toEqual(sampleNotebook.cells[1].source)
    expect(JSON.parse(doc.cells[3].source)).toEqual(sampleNotebook.cells[3].source)
    expect(parseNotebook(serializeNotebook(doc))).toEqual(doc)
    expect(parseProposal(source).id).not.toEqual(doc.id)
  })
  it('conserve le moteur de chaque cellule SQL et laisse le domaine en valider le choix', () => {
    for (const engine of [undefined, 'sqlite', 'duckdb']) {
      const doc = parseProposal(raw([{ ...sql, engine }]))
      expect(doc.cells[0].type).toBe('sql')
      expect(doc.cells[0].engine).toBe(engine)
      expect(parseNotebook(serializeNotebook(doc))).toEqual(doc)
    }
    for (const cell of [
      { ...sql, type: 'duckdb' },
      { ...sql, engine: 'mysql' },
      { ...sql, engine: null },
      { ...sql, type: 'python', engine: 'duckdb' },
    ])
      expect(() => parseProposal(raw([cell]))).toThrow()
  })
  it('respecte les indicateurs du graphique, avec somme par défaut', () => {
    const chart = (indicator: unknown) => ({
      name: 'evolution',
      type: 'chart',
      dependsOn: [sql.name],
      source: { kind: 'bar', x: 'mois', y: 'total', indicator },
    })
    for (const indicator of [undefined, 'sum', 'average', 'last', 'none']) {
      const doc = parseProposal(raw([sql, chart(indicator)]))
      expect(chartConfig(doc.cells[1]).indicator).toBe(indicator ?? 'sum')
    }
    for (const indicator of ['median', 'constructor', null, 2])
      expect(() => parseProposal(raw([sql, chart(indicator)]))).toThrow()
  })
  it('traite le code et les notes comme du texte, même avec des balises', () => {
    const source = 'throw new Error("Ne doit jamais être exécuté")'
    const doc = parseProposal(
      raw([
        { ...sql, type: 'markdown', name: 'note', source: '<script>texte</script>' },
        { ...sql, type: 'javascript', source },
      ]),
    )
    expect(doc.cells[0].source).toBe('<script>texte</script>')
    expect(doc.cells[1].source).toBe(source)
  })
  it('conserve le code Rust proposé et prépare les liens avec TypeScript', () => {
    const rust = { type: 'rust', name: 'calcul', source: 'json!({ "total": 42 })', dependsOn: [] }
    const doc = parseProposal(
      raw([rust, { type: 'typescript', name: 'total', source: 'calcul.total', dependsOn: ['calcul'] }]),
    )
    expect(doc.cells[0]).toMatchObject(rust)
    expect(doc.cells[1].dependsOn).toEqual([doc.cells[0].id])
    expect(notebookPrompt('Rust')).toContain('inputs["nom"]')
  })

  it('écarte les réponses vides, démesurées ou étrangères au format', () => {
    for (const input of [
      'texte',
      raw([]),
      raw(Array(11).fill(sql)),
      ' '.repeat(24_001),
      JSON.stringify({ ...sampleNotebook, id: 'impose' }),
      raw([{ ...sql, results: 'fausse sortie' }]),
      raw([{ ...sql, type: 'parameter' }]),
      raw([{ ...sql, source: '' }]),
      raw([{ ...sql, type: 'data', source: [null] }]),
      raw([{ ...sql, type: 'chart', source: { x: 'axe', y: 'mesure', kind: 'bar' } }]),
    ])
      expect(() => parseProposal(input)).toThrow()
  })
  it('refuse les dépendances inexistantes, les cycles et les noms réservés', () => {
    for (const cells of [
      [{ ...sql, dependsOn: ['absent'] }],
      [sql, sql],
      [{ ...sql, name: 'constructor' }],
      [
        { ...sql, dependsOn: ['suite'] },
        { ...sql, name: 'suite', dependsOn: ['bilan'] },
      ],
      [
        { ...sql, type: 'markdown' },
        { ...sql, name: 'suite', dependsOn: ['bilan'] },
      ],
    ])
      expect(() => parseProposal(raw(cells))).toThrow()
  })
})
