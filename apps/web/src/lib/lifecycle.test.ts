import { describe, expect, it, vi } from 'vitest'
import { defaultParameter, serializeNotebook, type Notebook } from '@trame/domain'
import type { KernelResult, KernelSession } from '@trame/kernels'
import { Session } from './session'

const number = (value: number) => JSON.stringify({ ...defaultParameter('number', 'Budget'), value })

it('associe la sauvegarde locale uniquement au contenu effectivement conservé', () => {
  const { session } = open()
  const initial = session.snapshot().doc
  session.markSaved(initial, 'v1')
  expect(session.snapshot().localVersion).toBe('v1')
  session.dispatch({ type: 'rename', title: 'Nouvelle règle' })
  session.markSaved(initial, 'v2')
  expect(session.snapshot().localVersion).toBeUndefined()
  session.markSaved(session.snapshot().doc, 'v3')
  session.versionDeleted('v1')
  expect(session.snapshot().localVersion).toBe('v3')
  session.versionDeleted('v3')
  expect(session.snapshot().localVersion).toBeUndefined()
  expect(session.snapshot().dirty).toBe(true)
})

function open() {
  const doc: Notebook = {
    id: 'scenario',
    title: 'Simulation',
    schemaVersion: 1,
    updatedAt: '2026-03-01T10:00:00Z',
    cells: [
      { id: 'n', name: 'note', type: 'markdown', source: 'Budget {{ budget }}', dependsOn: [] },
      { id: 'p', name: 'budget', type: 'parameter', source: number(10), dependsOn: [] },
      { id: 's', name: 'montants', type: 'sql', source: 'SELECT value FROM budget', dependsOn: ['p'] },
      {
        id: 'j',
        name: 'synthese',
        type: 'javascript',
        source: 'budget + montants[0].value',
        dependsOn: ['p', 's'],
      },
      { id: 'i', name: 'stock', type: 'python', source: '42', dependsOn: [] },
    ],
  }
  const run = vi.fn<KernelSession['run']>(async (lang, _code, inputs) => ({
    value: lang === 'sql' ? inputs.budget : lang === 'javascript' ? Number(inputs.budget) * 2 : 42,
    stdout: 'sortie privée',
  }))
  const dispose = vi.fn()
  const session = new Session(doc, false, { run, dispose })
  return { session, run, dispose, doc }
}

describe('Actualisation partielle d’un carnet paramétré', () => {
  it('transmet au SQL une table et au script une valeur scalaire, puis limite la relance aux dépendants', async () => {
    const { session, run } = open()
    await session.refresh()
    expect(run.mock.calls).toEqual([
      ['sql', 'SELECT value FROM budget', { budget: [{ value: 10 }] }],
      ['javascript', 'budget + montants[0].value', { budget: 10, montants: [{ value: 10 }] }],
      ['python', '42', {}],
    ])
    const independent = session.snapshot().results.i
    run.mockClear()
    await session.refresh()
    expect(run).not.toHaveBeenCalled()

    session.dispatch({ type: 'update', id: 'p', patch: { source: number(0) } })
    await session.run('p')
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().results.s.stale).toBe(true)
    expect(session.snapshot().results.j.stale).toBe(true)
    await session.refresh()
    expect(run.mock.calls).toEqual([
      ['sql', 'SELECT value FROM budget', { budget: [{ value: 0 }] }],
      ['javascript', 'budget + montants[0].value', { budget: 0, montants: [{ value: 0 }] }],
    ])
    expect(session.snapshot().results.i).toBe(independent)
    expect(session.snapshot().results.j.value).toBe(0)
    expect(session.snapshot().results.j.stale).toBeFalsy()
  })

  it('reprend après une erreur sans recalculer les entrées valides', async () => {
    const { session, run } = open()
    await session.run('s')
    run.mockClear()
    run.mockRejectedValueOnce(new Error('calcul interrompu'))
    await expect(session.refresh()).rejects.toThrow(/synthese/)
    expect(session.snapshot().running).toBeUndefined()
    expect(session.snapshot().results.i).toBeUndefined()
    await session.refresh()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['javascript', 'javascript', 'python'])
    expect(session.snapshot().results.j.error).toBeUndefined()
    expect(session.snapshot().results.j.value).toBe(20)
  })

  it('garde une erreur sans message visible et la relance au lieu de prendre sa sortie comme référence', async () => {
    const { session, run } = open()
    run.mockRejectedValueOnce(new Error(''))
    await expect(session.run('i')).rejects.toThrow(/stock/)
    expect(session.snapshot().results.i.error?.trim()).toBeTruthy()
    expect(() => session.capture()).toThrow()
    await session.refresh()
    expect(session.snapshot().results.i.value).toBe(42)
    expect(session.snapshot().results.i.error).toBeUndefined()
  })

  it('retire la sortie de la cellule convertie et périme ses consommateurs sans lancer le nouveau code', async () => {
    const { session, run } = open()
    await session.run()
    run.mockClear()
    session.dispatch({
      type: 'convert',
      id: 's',
      to: 'python',
      source: '[{"value":budget}]',
      dependsOn: ['p'],
    })
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().results.s).toBeUndefined()
    expect(session.snapshot().results.j.stale).toBe(true)
    expect(session.snapshot().results.i.stale).toBeFalsy()
    session.undo()
    expect(session.snapshot().doc.cells[2].type).toBe('sql')
    expect(Object.keys(session.snapshot().results).sort()).toEqual(['i', 'p'])
    await session.refresh()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'javascript'])
  })

  it('conserve document, sorties et historique intacts sur échec, et annule un lot complet en une seule fois', async () => {
    const { session, run, doc } = open()
    session.markImported()
    await session.run()
    run.mockClear()
    const before = session.snapshot()
    const changes = [
      { id: 'n', source: 'Nouveau texte' },
      { id: 's', source: 'SELECT value + 1 AS value FROM budget' },
    ]
    expect(() =>
      session.dispatch({ type: 'replace', changes: [...changes, { id: 'p', source: 'interdit' }] }),
    ).toThrow()
    expect(session.snapshot()).toBe(before)
    expect(session.canUndo).toBe(false)
    session.dispatch({ type: 'replace', changes })
    expect(session.snapshot().dirty).toBe(true)
    expect(session.snapshot().log).toHaveLength(before.log.length + 1)
    expect(JSON.stringify(session.snapshot().log)).not.toMatch(/Nouveau texte|sortie privée|SELECT/)
    expect(session.snapshot().results.j.stale).toBe(true)
    session.undo()
    expect(session.snapshot().doc).toEqual(doc)
    expect(session.canUndo).toBe(false)
    session.undo(true)
    expect(session.snapshot().doc.cells[0].source).toBe(changes[0].source)
    expect(session.snapshot().doc.cells[2].source).toBe(changes[1].source)
    expect(run).not.toHaveBeenCalled()
  })
})

describe('Conserver des références uniquement en mémoire', () => {
  it('garde la dernière référence jusqu’à son remplacement ou son oubli explicite', async () => {
    const { session } = open()
    expect(() => session.capture()).toThrow()
    await session.run()
    session.markExported()
    session.capture()
    const initial = session.snapshot().baseline!
    expect(initial.results.j.value).toBe(20)
    expect(session.snapshot().dirty).toBe(false)
    session.dispatch({ type: 'update', id: 'p', patch: { source: number(30) } })
    await session.refresh()
    expect(session.snapshot().results.j.value).toBe(60)
    expect(initial.results.j.value).toBe(20)
    expect(initial.results.j.stale).toBeFalsy()
    session.dispatch({ type: 'remove', id: 'j' })
    expect(session.snapshot().baseline?.names.j).toBe('synthese')
    expect(serializeNotebook(session.snapshot().doc)).not.toMatch(/baseline|sortie privée/)
    session.forget()
    expect(session.snapshot().baseline).toBeUndefined()
    expect(session.snapshot().results.s.value).toEqual([{ value: 30 }])
  })
  it('exclut les sorties périmées et en erreur puis efface la référence avec les résultats', async () => {
    const { session, run } = open()
    await session.run()
    session.dispatch({ type: 'update', id: 's', patch: { source: 'requête erronée' } })
    run.mockRejectedValueOnce(new Error('échec'))
    await expect(session.refresh()).rejects.toThrow()
    session.capture()
    expect(Object.keys(session.snapshot().baseline!.results).sort()).toEqual(['i', 'p'])
    session.clear()
    expect(session.snapshot().baseline).toBeUndefined()
    expect(session.snapshot().results).toEqual({})
    expect(session.canUndo).toBe(false)
  })
})

describe('Cycle de vie du mode interactif', () => {
  it('relance toutes les branches lors d’une actualisation interactive, y compris les résultats prêts', async () => {
    const { session, run, dispose } = open()
    session.setInteractive(true)
    await session.run()
    run.mockClear()
    dispose.mockClear()
    await session.refresh()
    expect(dispose).toHaveBeenCalled()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'javascript', 'python'])
    expect(run.mock.calls.every((args) => args[3] === true)).toBe(true)
  })

  it('réutilise les moteurs pour une cible et les réinitialise pour une exécution complète ou un redémarrage explicite', async () => {
    const { session, run, dispose } = open()
    await session.run('i')
    session.setInteractive(true)
    expect(dispose).toHaveBeenCalled()
    expect(session.snapshot().results).toEqual({})
    run.mockClear()
    dispose.mockClear()
    await session.run('s')
    await session.run('j')
    expect(run.mock.calls.map(([language, , , shared]) => [language, shared])).toEqual([
      ['sql', true],
      ['javascript', true],
    ])
    expect(dispose).not.toHaveBeenCalled()
    run.mockClear()
    await session.run()
    expect(dispose).toHaveBeenCalled()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'javascript', 'python'])
    expect(run.mock.calls.every((args) => args[3] === true)).toBe(true)
    dispose.mockClear()
    session.setInteractive(true)
    expect(dispose).toHaveBeenCalled()
    expect(session.snapshot().interactive).toBe(true)
    expect(session.snapshot().results).toEqual({})
  })
  it('ferme les moteurs interactifs à l’annulation du code ou au changement de carnet, et préserve les sorties reproductibles', async () => {
    const { session, dispose, run } = open()
    session.setInteractive(true)
    session.dispatch({ type: 'update', id: 'i', patch: { source: '6 * 7' } })
    await session.run('i')
    expect(run).toHaveBeenLastCalledWith('python', '6 * 7', {}, true)
    dispose.mockClear()
    session.undo()
    expect(dispose).toHaveBeenCalled()
    expect(session.snapshot().results).toEqual({})
    await session.run('i')
    dispose.mockClear()
    session.release()
    expect(dispose).toHaveBeenCalled()
    expect(session.snapshot().interactive).toBe(false)
    expect(session.snapshot().results).toEqual({})
    await session.run('i')
    expect(run).toHaveBeenLastCalledWith('python', '42', {})
    session.release()
    expect(session.snapshot().results.i.value).toBe(42)
  })
  it('ignore la réponse d’un moteur libéré même si elle arrive après la relance', async () => {
    const { session, run } = open()
    session.setInteractive(true)
    let finish!: (value: KernelResult) => void
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const pending = session.run('s')
    expect(session.snapshot().running).toBe('s')
    session.release()
    expect(session.snapshot().running).toBeUndefined()
    await session.refresh()
    finish({ value: 'ancienne session', stdout: '' })
    await pending
    expect(session.snapshot().results.s.value).toEqual([{ value: 10 }])
    expect(session.snapshot().results.j.value).toBe(20)
    expect(session.snapshot().running).toBeUndefined()
  })
})
