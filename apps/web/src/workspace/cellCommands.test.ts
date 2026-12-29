import { describe, expect, it, vi } from 'vitest'
import type { Cell } from '@trame/domain'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { cellCommands } from './cellCommands'

function setup(cell: Cell) {
  const session = new Session(blank('Test', [cell]))
  const run = vi.fn()
  const insert = (cell: Cell, index: number) => session.dispatch({ type: 'insert', cell, index })
  const setOverlay = vi.fn()
  const askImport = vi.fn()
  const commands = cellCommands(
    { session, state: session.snapshot(), insert, run },
    { close: vi.fn(), focus: cell.id, setFocus: vi.fn(), setOverlay },
    { askImport },
  )
  return { session, run, commands, setOverlay, askImport }
}

describe('Commandes de cellule', () => {
  it('utilise le nom actuel de la vue avec DuckDB et refuse les versions de son aperçu', () => {
    const view = makeCell('sql', 'ventes', 'SELECT 1 AS id')
    view.view = true
    view.engine = 'duckdb'
    const { session, commands, setOverlay } = setup(view)
    session.registry.record({ ...view, view: undefined }, { value: [{ id: 1 }], ms: 1 }, [])
    commands.queryTable(view, 1)
    expect(setOverlay).not.toHaveBeenCalled()
    commands.createQuery(view, 'SELECT COUNT(*) FROM ventes', false, 'sqlite')
    expect(session.snapshot().doc.cells[1]).toMatchObject({ engine: 'duckdb', dependsOn: [view.id] })
  })

  it.each(['none', 'globalthis'])('choisit un alias valide pour la fonction Python %s', (name) => {
    const python = makeCell('python', 'calcul', 'def ' + name + '(): return 42')
    const { session, commands } = setup(python)
    commands.insertCall(python, name)
    expect(session.snapshot().doc.cells[1]).toMatchObject({
      source: 'calcul_' + name + '()',
      bindings: [{ name, cellId: python.id, alias: 'calcul_' + name }],
    })
  })

  it('insère un appel TypeScript qualifié juste après sa cellule Rust, sans l’exécuter', () => {
    const rust = makeCell('rust', 'finance', 'pub fn calcul() -> i32 { 42 }')
    const { session, commands, run } = setup(rust)
    commands.insertCall(rust, 'calcul')
    expect(session.snapshot().doc.cells[1]).toMatchObject({
      type: 'typescript',
      source: 'finance.calcul()',
      dependsOn: [rust.id],
      bindings: [{ name: 'calcul', cellId: rust.id, alias: 'finance.calcul' }],
    })
    expect(run).not.toHaveBeenCalled()
  })

  it('ouvre le formulaire sur une version précise même sans résultat actif et sans copier les données', () => {
    const table = makeCell('data', 'ventes', '')
    const { session, commands, setOverlay, run } = setup(table)
    session.registry.record(table, { value: [{ prix: 35 }], ms: 1 }, [])
    commands.queryTable(table, 1)
    expect(setOverlay).toHaveBeenCalledWith({ query: table, revision: 1 })
    commands.queryTable(table, 2)
    session.clear()
    commands.queryTable(table, 1)
    expect(setOverlay).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('passe par le contrôle de confiance pour exécuter une nouvelle requête SQL', () => {
    const table = makeCell('data', 'ventes', '[]')
    const { session, run, commands } = setup(table)
    const direct = vi.spyOn(session, 'run')
    commands.createQuery(table, 'SELECT * FROM ventes', true, 'duckdb')
    const query = session.snapshot().doc.cells[1]
    expect(query).toMatchObject({ type: 'sql', engine: 'duckdb', dependsOn: [table.id] })
    expect(run).toHaveBeenCalledWith(query.id)
    expect(direct).not.toHaveBeenCalled()
  })

  it('attend une confirmation avant de remplacer ou retirer une cellule', () => {
    const note = makeCell('markdown', 'note', 'À conserver')
    const { session, commands, setOverlay } = setup(note)
    commands.convert(note, 'data', note.source)
    expect(session.snapshot().doc.cells[0]).toEqual(note)
    setOverlay.mock.calls[0][0].action()
    const cell = session.snapshot().doc.cells[0]
    expect(cell).toMatchObject({ id: note.id, type: 'data', source: '' })
    commands.remove(cell)
    expect(session.snapshot().doc.cells).toHaveLength(1)
    setOverlay.mock.calls[1][0].action()
    expect(session.snapshot().doc.cells).toHaveLength(0)
  })

  it('insère un appel TypeScript lié sans exécuter son code et délègue une demande de fichier', () => {
    const python = makeCell('python', 'calcul', 'def total(): return 42')
    const { session, run, commands, askImport } = setup(python)
    commands.add('upload', 1)
    expect(askImport).toHaveBeenCalledWith({ index: 1 })
    commands.insertCall(python, 'total')
    expect(session.snapshot().doc.cells[1]).toMatchObject({
      type: 'typescript',
      source: 'total()',
      dependsOn: [python.id],
      bindings: [{ name: 'total', cellId: python.id, alias: 'total' }],
    })
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().results).toEqual({})
  })
})
