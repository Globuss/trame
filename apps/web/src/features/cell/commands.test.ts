import { describe, expect, it, vi } from 'vitest'
import { defaultParameter, type Cell } from '@trame/domain'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { cellCommands } from './commands'
import { chartRows, eligibleSources, readConfig } from './settings'

function setup(...cells: Cell[]) {
  const kernel = { run: vi.fn(), dispose: vi.fn() }
  const session = new Session(blank('Carnet', cells), false, kernel)
  const cell = () => session.snapshot().doc.cells[0]
  const commands = () => cellCommands(cell(), 0, session)
  return { kernel, session, cell, commands }
}

it('annule le formatage indépendamment des frappes voisines et sans lancer de calcul', () => {
  const { commands, cell, kernel, session } = setup(makeCell('python', 'prix', ''))
  commands().update('x=2')
  commands().update('x = 2', true)
  commands().update('x = 20')
  session.undo()
  expect(cell().source).toBe('x = 2')
  session.undo()
  expect(cell().source).toBe('x=2')
  session.undo(true)
  expect(cell().source).toBe('x = 2')
  expect(kernel.run).not.toHaveBeenCalled()
})

describe('Relier les entrées du carnet', () => {
  it('choisit DuckDB quand une complétion lie la cible d’un UPDATE', () => {
    const table = makeCell('data', 'ventes', '[]')
    const { cell, commands, kernel } = setup(makeCell('sql', 'corriger', 'UPDATE ventes'), table)
    commands().reference(table.id)
    expect(cell()).toMatchObject({ dependsOn: [table.id], engine: 'duckdb' })
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it('conserve les fonctions Python ajoutées successivement et délie uniquement la dernière référence', () => {
    const source = makeCell('python', 'tarifs', '')
    const { cell, commands, kernel } = setup(makeCell('typescript', 'bilan', ''), source)
    const { reference } = commands()
    reference(source.id, 'total', 'tarifs_total')
    reference(source.id, 'remise')
    reference(source.id, 'total')
    expect(cell().dependsOn).toEqual([source.id])
    expect(cell().bindings?.map((b) => b.alias)).toEqual(['tarifs_total', 'remise'])
    commands().unlink(cell().bindings![0])
    expect(cell().dependsOn).toEqual([source.id])
    commands().unlink(cell().bindings![0])
    expect(cell().dependsOn).toEqual([])
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it('active DuckDB à la première référence Parquet sans ouvrir de fichier', () => {
    const data = { ...makeCell('data', 'ventes', ''), parquet: true as const }
    const { cell, commands, kernel, session } = setup(makeCell('sql', 'bilan', ''), data)
    commands().reference(data.id)
    expect(cell()).toMatchObject({ dependsOn: [data.id], engine: 'duckdb' })
    expect(session.hasFile(data.id)).toBe(false)
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it.each(['csv', 'tsv'] as const)('lie une référence %s à DuckDB ou Python uniquement', (delimited) => {
    const data = { ...makeCell('data', 'ventes', ''), delimited }
    const { cell, commands, kernel, session } = setup(makeCell('sql', 'bilan', ''), data)
    const { doc } = session.snapshot()
    expect(eligibleSources(doc, cell())).toEqual([data])
    expect(eligibleSources(doc, { ...cell(), type: 'python' })).toEqual([data])
    expect(eligibleSources(doc, { ...cell(), type: 'typescript' })).toEqual([])
    commands().reference(data.id)
    expect(cell()).toMatchObject({ dependsOn: [data.id], engine: 'duckdb' })
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it('écarte les notes et les cycles et réserve les références Parquet à SQL et Python', () => {
    const data = makeCell('data', 'ventes', '[]')
    const file = { ...makeCell('data', 'commandes', ''), parquet: true as const }
    const note = makeCell('markdown', 'introduction', '')
    const sql = makeCell('sql', 'requete', '')
    const analysis = makeCell('python', 'analyse', '', [sql.id])
    const chart = makeCell('chart', 'bilan', '', [analysis.id])
    const doc = blank('Carnet', [note, data, file, sql, analysis, chart])
    expect(eligibleSources(doc, sql)).toEqual([data, file])
    expect(eligibleSources(doc, analysis)).toEqual([data, file, sql])
    expect(eligibleSources(doc, { ...analysis, type: 'r' })).toEqual([data, sql])
  })
})

describe('Modifier les données et le graphique', () => {
  it('préserve le résultat et l’historique quand les réglages sont inchangés', () => {
    const data = makeCell('data', 'ventes', '[]')
    const { commands, session } = setup(
      makeCell('sql', 'total', 'SELECT * FROM ventes', [data.id]),
      data,
    )
    const previous = session.snapshot()
    commands().saveSettings({ name: 'total', engine: 'sqlite', dependsOn: [data.id] })
    expect(session.snapshot()).toBe(previous)
    commands().saveSettings({ engine: 'duckdb' })
    expect(session.snapshot().doc.cells[0].engine).toBe('duckdb')
  })

  it('ne recalcule le paramètre qu’après un changement validé', () => {
    const source = JSON.stringify(defaultParameter())
    const { commands, session } = setup(makeCell('parameter', 'budget', source))
    const run = vi.spyOn(session, 'run').mockResolvedValue(undefined)
    commands().saveSettings({ name: 'budget', source })
    expect(run).not.toHaveBeenCalled()
    expect(() => commands().saveSettings({ source: '{}' })).toThrow()
    expect(run).not.toHaveBeenCalled()
    commands().saveSettings({ source: JSON.stringify(defaultParameter('range')) })
    expect(run).toHaveBeenCalledExactlyOnceWith(session.snapshot().doc.cells[0].id)
  })

  it('change le tracé sans exécuter la source et conserve la moyenne', () => {
    const source = makeCell('python', 'ventes', 'variable_privee()')
    const config = {
      title: 'Évolution',
      kind: 'line',
      x: 'mois',
      y: 'ventes',
      compare: '',
      unit: '€',
      indicator: 'average',
    }
    const chart = makeCell('chart', 'bilan', JSON.stringify(config), [source.id])
    const { commands, cell, kernel, session } = setup(chart, source)
    const preview = vi.spyOn(session, 'previewChart').mockResolvedValue(undefined)
    const run = vi.spyOn(session, 'run')
    commands().chooseChartKind('bar')
    expect(readConfig(cell())).toEqual({ ...config, kind: 'bar' })
    commands().saveSettings({ name: 'courbe' })
    expect(preview).toHaveBeenCalledTimes(2)
    expect(run).not.toHaveBeenCalled()
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it('laisse le formulaire signaler une erreur de validation sans lancer d’aperçu', () => {
    const { commands, session } = setup(makeCell('chart', 'bilan', ''))
    const preview = vi.spyOn(session, 'previewChart')
    expect(() => commands().saveSettings({ name: 'nom impossible' })).toThrow()
    expect(preview).not.toHaveBeenCalled()
  })

  it('sépare la saisie de JSON de la validation dans le tableau', () => {
    const data = makeCell('data', 'ventes', '[]')
    const { commands, session } = setup(data)
    const run = vi.spyOn(session, 'run').mockResolvedValue(undefined)
    commands().update('[{"prix":3}]')
    expect(run).not.toHaveBeenCalled()
    commands().updateTable('[{"prix":4}]')
    expect(run).toHaveBeenCalledExactlyOnceWith(data.id)
  })

  it('lit le tableau actuel depuis la source et ignore un résultat précédent si le JSON est incomplet', () => {
    const old = [{ prix: 0 }]
    expect(chartRows(makeCell('data', 'ventes', '[{"prix":5}]'), old)).toEqual([{ prix: 5 }])
    expect(chartRows(makeCell('data', 'ventes', '['), old)).toBeNull()
    expect(chartRows(makeCell('python', 'ventes', 'code'), old)).toEqual(old)
  })
})

it('suspend et réactive depuis le menu sans perdre les liaisons ni exécuter de code', () => {
  const source = makeCell('python', 'source_a', '42')
  const consumer = makeCell('typescript', 'total', 'source_a * 2', [source.id])
  const { commands, cell, kernel } = setup(consumer, source)
  commands().toggleDisabled()
  expect(cell()).toEqual({ ...consumer, disabled: true })
  commands().toggleDisabled()
  expect(cell()).toEqual(consumer)
  expect(kernel.run).not.toHaveBeenCalled()
})
