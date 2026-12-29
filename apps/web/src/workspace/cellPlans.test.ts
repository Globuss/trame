import { describe, expect, it } from 'vitest'
import { applyCommand, parseParameter } from '@trame/domain'
import { blank, makeCell } from '@/lib/templates'
import { emptyNote, planConversion, planInsertion, requiresConfirmation } from './cellPlans'

const rows = [{ mois: 'Janvier', total: 25 }]
const output = { value: rows, stdout: '', ms: 1 }
const table = makeCell('data', 'ventes', JSON.stringify(rows))
const parquet = { ...makeCell('data', 'archive', ''), parquet: true as const }

describe('Préparation des cellules dans le carnet', () => {
  it('relie un contrôle au dernier tableau utilisable, même un fichier lié', () => {
    const chart = makeCell('chart', 'graphique', '{}', [table.id])
    const state = { doc: blank('Analyse', [table, parquet, chart]), results: { [chart.id]: output } }
    const { cell, preview } = planInsertion(state, 'quality', 3)
    expect(cell).toMatchObject({ name: 'controle', type: 'quality', dependsOn: [parquet.id] })
    expect(JSON.parse(cell.source)).toEqual({ kind: 'required', column: '', severity: 'warning' })
    expect(preview).toBe(false)
    expect(planConversion(state, chart, 'quality', '').command.dependsOn).toEqual([table.id])
    expect(requiresConfirmation(table, 'quality', table.source)).toBe(true)
  })

  it('réserve la vue automatique aux cellules SQL lors de l’ajout et de la conversion', () => {
    const source = makeCell('sql', 'source', 'SELECT * FROM range(10001)')
    source.engine = 'duckdb'
    const query = makeCell('sql', 'total', 'SELECT COUNT(*) FROM source', [source.id])
    const state = {
      doc: blank('Analyse', [source, query]),
      results: { [source.id]: { ...output, view: true as const } },
    }
    expect(planInsertion(state, 'sql', 1).cell).toMatchObject({
      engine: 'duckdb',
      dependsOn: [source.id],
      source: 'SELECT * FROM "source";',
    })
    expect(planInsertion(state, 'chart', 1).cell.dependsOn).toEqual([])
    expect(planInsertion(state, 'chart', 1, source).cell.dependsOn).toEqual([])
    expect(planConversion(state, query, 'chart', '').command.dependsOn).toEqual([])
    expect(planConversion(state, query, 'typescript', '').command.dependsOn).toEqual([])
  })

  it('lie directement une vue en DuckDB et ne trace jamais son aperçu', () => {
    const view = makeCell('sql', 'archive', 'SELECT * FROM ventes')
    view.view = true
    view.engine = 'duckdb'
    const query = makeCell('sql', 'total', 'SELECT COUNT(*) FROM archive', [view.id])
    const state = { doc: blank('Analyse', [view, query]), results: { [view.id]: output } }
    expect(planInsertion(state, 'sql', 1).cell).toMatchObject({
      engine: 'duckdb',
      dependsOn: [view.id],
      source: 'SELECT * FROM "archive";',
    })
    expect(planInsertion(state, 'chart', 1).cell.dependsOn).toEqual([])
    expect(planInsertion(state, 'chart', 1, view).preview).toBe(false)
    expect(planConversion(state, query, 'chart', '').command.dependsOn).toEqual([])
    expect(planConversion(state, query, 'python', '').command.dependsOn).toEqual([])
  })

  it('propose DuckDB pour une écriture collée sans élargir les entrées autorisées', () => {
    const note = makeCell('markdown', 'note', 'UPDATE ventes SET total = 3')
    const state = { doc: blank('Analyse', [table, note]), results: {} }
    const { command } = planConversion(state, note, 'sql', note.source)
    expect(command).toMatchObject({ engine: 'duckdb', dependsOn: [] })
  })

  it('ajoute Rust sans parcourir ni lier automatiquement les résultats précédents', () => {
    const source = makeCell('python', 'donnees', '[]')
    const note = makeCell('markdown', 'note', '')
    const state = {
      doc: blank('Analyse', [source, note]),
      results: {
        [source.id]: {
          ...output,
          get value(): never {
            throw new Error('Résultat lu')
          },
        },
      },
    }
    const { cell, preview } = planInsertion(state, 'rust', 2)
    expect(cell).toMatchObject({ type: 'rust', dependsOn: [], source: expect.stringContaining('json!') })
    expect(preview).toBe(false)
    expect(planConversion(state, note, 'rust', '42').command.source).toBe('42')
  })

  it('propose DuckDB pour le Parquet et limite un graphique aux données compatibles', () => {
    const doc = blank('Exemple', [table, parquet])
    const state = { doc, results: { [table.id]: output, [parquet.id]: output } }
    const query = planInsertion(state, 'sql', 2)
    expect(query.cell).toMatchObject({
      engine: 'duckdb',
      dependsOn: [parquet.id],
      source: 'SELECT * FROM "archive";',
    })
    expect(planInsertion(state, 'sql', 1).cell.source).toBe('SELECT * FROM "ventes" LIMIT 10;')
    const chart = planInsertion(state, 'chart', 2)
    expect(chart.preview).toBe(true)
    expect(chart.cell.dependsOn).toEqual([table.id])
    expect(JSON.parse(chart.cell.source)).toMatchObject({ x: 'mois', y: 'total' })
    expect(doc.cells).toEqual([table, parquet])
  })

  it('ne prévisualise ni une sortie périmée ni un graphique de plus de 1 000 lignes', () => {
    const doc = blank('Exemple', [table])
    for (const result of [
      { ...output, stale: true },
      { ...output, value: Array(1001).fill(rows[0]) },
    ]) {
      const state = { doc, results: { [table.id]: result } }
      expect(planInsertion(state, 'chart', 1).preview).toBe(false)
    }
  })

  it('ne réutilise que la note initiale vide et respecte les noms personnalisés', () => {
    const note = makeCell('markdown', 'note', '')
    const doc = blank('Exemple', [note])
    expect(emptyNote(doc)).toBe(note)
    expect(emptyNote(blank('Texte', [{ ...note, source: 'Conserver' }]))).toBeUndefined()
    expect(emptyNote(blank('Texte', [{ ...note, name: 'objectif' }]))).toBeUndefined()
    expect(emptyNote(blank('Texte', [note, table]))).toBeUndefined()
    const { command } = planConversion({ doc, results: {} }, note, 'parameter', '', note.id)
    const param = applyCommand(doc, command).notebook.cells[0]
    expect(param).toMatchObject({ name: 'parametre', type: 'parameter', dependsOn: [] })
    expect(parseParameter(param.source)).toBeDefined()
  })

  it('écarte les dépendances circulaires et retire les sources Parquet hors SQL', () => {
    const input = makeCell('python', 'calcul', '1')
    const downstream = makeCell('python', 'suite', 'calcul', [input.id])
    const state = {
      doc: blank('Exemple', [parquet, downstream, input]),
      results: { [downstream.id]: output },
    }
    const { command } = planConversion(state, input, 'sql', '')
    expect(command).toMatchObject({ engine: 'duckdb', dependsOn: [parquet.id] })
    const doc = applyCommand(state.doc, command).notebook
    const back = planConversion({ ...state, doc }, doc.cells[2], 'python', '42')
    expect(back.command.dependsOn).toEqual([])
    expect(back.command.engine).toBeUndefined()
  })

  it('demande confirmation aux conversions qui remplacent un contenu existant', () => {
    const note = makeCell('markdown', 'description', 'Conserver')
    expect(requiresConfirmation(note, 'parameter', note.source)).toBe(true)
    expect(requiresConfirmation(note, 'chart', note.source)).toBe(true)
    expect(requiresConfirmation(note, 'data', note.source)).toBe(true)
    expect(requiresConfirmation(note, 'data', table.source)).toBe(false)
    expect(requiresConfirmation(note, 'typescript', note.source)).toBe(false)
    const state = { doc: blank('Exemple', [note]), results: {} }
    expect(planConversion(state, note, 'data', note.source).command.source).toBe('')
    expect(planConversion(state, note, 'data', table.source).command.source).toBe(table.source)
  })
})
