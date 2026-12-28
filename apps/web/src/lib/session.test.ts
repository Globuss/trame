import { parseNotebook, serializeNotebook, type Notebook } from '@trame/domain'
import type { KernelResult, KernelSession } from '@trame/kernels'
import { describe, expect, it, vi } from 'vitest'
import { Session } from './session'
import { executionBlocks, executionPlan } from './executionPlan'
import { examples } from './templates'

const rows = [{ mois: 'mars', montant: 25 }]
const chart = { title: 'Ventes', x: 'mois', y: 'montant', compare: '', unit: '€', kind: 'bar' }

function sales(): Notebook {
  return {
    schemaVersion: 1,
    title: 'Rapport',
    id: 'rep',
    updatedAt: '2026-03-01T12:00:00Z',
    cells: [
      { id: 'a', name: 'resume', type: 'python', source: 'len(recettes)', dependsOn: ['b'] },
      { id: 'b', name: 'recettes', type: 'sql', source: 'SELECT * FROM ventes', dependsOn: ['c'] },
      { id: 'c', name: 'ventes', type: 'data', source: JSON.stringify(rows), dependsOn: [] },
      { id: 'd', name: 'graphe', type: 'chart', source: JSON.stringify(chart), dependsOn: ['c'] },
    ],
  }
}

function open(example = false) {
  const run = vi.fn<KernelSession['run']>(async (language) => ({
    value: language === 'sql' ? rows : 1,
    stdout: 'sortie privée',
  }))
  const dispose = vi.fn()
  const session = new Session(sales(), example, { run, dispose })
  return { session, run, dispose }
}

describe('Désactiver une branche du carnet', () => {
  function disable(session: Session, id: string, value = true) {
    session.dispatch({ type: 'update', id, patch: { disabled: value ? true : undefined } })
  }

  it('retire les résultats de la branche, conserve les versions et relance les autres calculs', async () => {
    const { session, run } = open()
    await session.run()
    const saved = session.snapshot().results.d
    disable(session, 'b')
    const { doc, results } = session.snapshot()
    expect(executionPlan(doc)).toEqual(['c', 'd'])
    expect(executionBlocks(doc).get('a')?.name).toBe('recettes')
    expect(results.d).toBe(saved)
    expect(results.b).toBeUndefined()
    expect(results.a).toBeUndefined()
    expect(session.registry.latest('b')?.revision).toBe(1)
    run.mockClear()
    await session.run()
    expect(session.snapshot().results.d.revision).toBe(2)
    await expect(session.run('b')).rejects.toThrow(/recettes.*désactivée/)
    await expect(session.run('a')).rejects.toThrow(/Réactivez.*recettes/)
    expect(run).not.toHaveBeenCalled()
    disable(session, 'b', false)
    expect(session.snapshot().results.b).toBeUndefined()
    await session.refresh()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'python'])
    expect(session.snapshot().results.a.revision).toBe(2)
    expect(session.snapshot().results.d.revision).toBe(2)
  })

  it('ne recalcule pas une branche bloquée dans un exemple, une actualisation ou un aperçu', async () => {
    const doc = sales()
    doc.cells[2].disabled = true
    const run = vi.fn<KernelSession['run']>()
    const session = new Session(doc, true, { run, dispose: vi.fn() })
    expect(session.snapshot().results).toEqual({})
    await session.run()
    await session.refresh()
    await expect(session.previewChart('d')).rejects.toThrow(/Réactivez.*ventes/)
    expect(session.snapshot().results).toEqual({})
    expect(run).not.toHaveBeenCalled()
  })

  it('exclut le moteur désactivé avant de demander un profil au serveur', async () => {
    const doc = sales()
    doc.cells[1].type = 'rust'
    doc.cells[1].disabled = true
    const run = vi.fn<KernelSession['run']>()
    const session = new Session(doc, false, { run, dispose: vi.fn() })
    await session.run()
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().results.d.value).toEqual(rows)
    disable(session, 'b', false)
    await expect(session.run()).rejects.toThrow(/Podman.*Rust/)
  })

  it('annule et rétablit sans restaurer de sorties périmées, même indirectes', async () => {
    const { session, run } = open()
    await session.run()
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT 1' } })
    expect(session.snapshot().results.b.stale).toBe(true)
    disable(session, 'b')
    expect(session.snapshot().results.b).toBeUndefined()
    session.undo()
    expect(session.snapshot().doc.cells[1].disabled).toBeUndefined()
    expect(session.snapshot().results.b).toBeUndefined()
    await session.run('a')
    expect(run).toHaveBeenCalledTimes(4)
    session.undo(true)
    expect(session.snapshot().doc.cells[1].disabled).toBe(true)
    expect(session.snapshot().results.a).toBeUndefined()
    expect(session.snapshot().results.b).toBeUndefined()
    expect(session.snapshot().results.d.revision).toBe(1)
  })

  it('préserve une requête sur une version précise et bloque la dernière valeur', async () => {
    const { session, run } = open()
    await session.run('c')
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT * FROM ventes@v1' } })
    await session.run('a')
    const before = session.snapshot().results
    disable(session, 'c')
    expect(session.snapshot().results.a).toBe(before.a)
    expect(session.snapshot().results.b).toBe(before.b)
    expect(session.snapshot().results.d).toBeUndefined()
    expect(executionPlan(session.snapshot().doc)).toEqual(['b', 'a'])
    await session.run('b')
    expect(run).toHaveBeenLastCalledWith('sql', 'SELECT * FROM "ventes"', { ventes: rows })
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT * FROM ventes' } })
    expect(session.snapshot().results.b).toBeUndefined()
    await expect(session.run('b')).rejects.toThrow(/Réactivez.*ventes/)
  })

  it('efface la mémoire implicite du noyau interactif à la désactivation', async () => {
    const { session, dispose } = open()
    session.setInteractive(true)
    await session.run('a')
    dispose.mockClear()
    disable(session, 'b')
    expect(dispose).toHaveBeenCalledOnce()
    expect(session.snapshot().interactive).toBe(true)
    expect(session.snapshot().results).toEqual({})
    await expect(session.run('a')).rejects.toThrow(/Réactivez.*recettes/)
  })

  it('arrête le calcul en cours et ignore un retour tardif après désactivation', async () => {
    const { session, run, dispose } = open()
    let finish!: (value: KernelResult) => void
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const execution = session.run('a')
    disable(session, 'b')
    finish({ value: rows, stdout: '' })
    await execution
    expect(dispose).toHaveBeenCalledOnce()
    expect(session.snapshot().running).toBeUndefined()
    expect(session.snapshot().results.b).toBeUndefined()
    expect(run).toHaveBeenCalledOnce()
  })

  it('refuse la lecture d’un fichier lié à une cellule désactivée avant le transfert', async () => {
    const doc = sales()
    const cell = { ...doc.cells[2], parquet: true as const, source: '' }
    doc.cells = [cell]
    const run = vi.fn<KernelSession['run']>()
    const session = new Session(doc, false, { run, dispose: vi.fn() })
    disable(session, 'c')
    await expect(session.attachParquet(cell, new File([], 'test.parquet'), 0)).rejects.toThrow(
      /Réactivez/,
    )
    expect(run).not.toHaveBeenCalled()
  })
})

describe('Exécuter le rapport de ventes', () => {
  it('ouvre chaque exemple fourni et peut le réimporter sans ses résultats ni exécution automatique', () => {
    const kernel = { run: vi.fn<KernelSession['run']>(), dispose: vi.fn() }
    for (const doc of examples()) {
      const sample = new Session(doc, true, kernel)
      const exported = serializeNotebook(sample.snapshot().doc)
      const restored = new Session(parseNotebook(exported), false, kernel)
      expect(restored.snapshot().doc).toEqual(doc)
      expect(restored.snapshot().results).toEqual({})
    }
    expect(kernel.run).not.toHaveBeenCalled()
  })

  it('n’exécute rien à l’ouverture et réserve les aperçus aux données et graphiques des exemples', () => {
    const imported = open()
    expect(imported.session.snapshot().results).toEqual({})
    expect(imported.run).not.toHaveBeenCalled()
    const example = open(true)
    expect(example.run).not.toHaveBeenCalled()
    expect(example.session.snapshot().results).toEqual({
      c: { value: rows, ms: 0, stdout: '', revision: 1 },
      d: { value: rows, ms: 0, stdout: '', revision: 1 },
    })
  })

  it('enchaîne les moteurs par nom de variable et ne réutilise les entrées que pour une relance ciblée', async () => {
    const { session, run } = open()
    await session.run('a')
    expect(run.mock.calls).toEqual([
      ['sql', 'SELECT * FROM ventes', { ventes: rows }],
      ['python', 'len(recettes)', { recettes: rows }],
    ])
    expect(session.snapshot().results.d).toBeUndefined()
    await session.run('a')
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'python', 'python'])
    await session.run()
    expect(run.mock.calls.map(([lang]) => lang)).toEqual(['sql', 'python', 'python', 'sql', 'python'])
    expect(session.snapshot().results.d.value).toEqual(rows)
    expect(JSON.stringify(session.snapshot().log)).not.toMatch(/SELECT|len\(|mars|privée/)
  })

  it('signale les calculs à refaire et préserve le graphique indépendant', async () => {
    const { session, run } = open()
    await session.run()
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT mois FROM ventes' } })
    const { results } = session.snapshot()
    expect(results.a.stale).toBe(true)
    expect(results.b.stale).toBe(true)
    expect(results.c.stale).toBeFalsy()
    expect(results.d.stale).toBeFalsy()
    await session.run('a')
    expect(run).toHaveBeenNthCalledWith(3, 'sql', 'SELECT mois FROM ventes', { ventes: rows })
    expect(session.snapshot().results.a.stale).toBeFalsy()
    session.dispatch({ type: 'remove', id: 'b' })
    expect(session.snapshot().results.b).toBeUndefined()
    expect(session.snapshot().results.a.stale).toBe(true)
  })

  it('arrête le rapport sur erreur, garde le détail dans la cellule et autorise un nouvel essai', async () => {
    const { session, run } = open()
    run.mockRejectedValueOnce(new Error('instruction confidentielle'))
    await expect(session.run('a')).rejects.toThrow(/recettes/)
    expect(run).toHaveBeenCalledTimes(1)
    expect(session.snapshot().running).toBeUndefined()
    expect(session.snapshot().results.b.error).toBe('instruction confidentielle')
    expect(JSON.stringify(session.snapshot().log)).not.toContain('confidentielle')
    await session.run('a')
    expect(session.snapshot().results.a.value).toBe(1)
    expect(session.snapshot().results.b.error).toBeUndefined()
  })

  it('refuse une série de texte avant le tracé du graphique', async () => {
    const { session, run } = open()
    session.dispatch({
      type: 'update',
      id: 'd',
      patch: { source: JSON.stringify({ ...chart, y: 'mois' }) },
    })
    await expect(session.run('d')).rejects.toThrow(/graphe/)
    expect(session.snapshot().results.d.error).toMatch(/numériques/)
    expect(run).not.toHaveBeenCalled()
  })

  it('ignore les doubles clics et les retours tardifs d’un calcul interrompu par une modification', async () => {
    const { session, run, dispose } = open()
    let finish!: (value: KernelResult) => void
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const first = session.run('a')
    expect(session.snapshot().running).toBe('b')
    await session.run('b')
    expect(run).toHaveBeenCalledTimes(1)
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT 1' } })
    expect(dispose).toHaveBeenCalled()
    await session.run('b')
    finish({ value: 'ancien résultat', stdout: '' })
    await first
    expect(session.snapshot().results.b.value).toEqual(rows)
    expect(session.snapshot().results.a).toBeUndefined()
    expect(session.snapshot().running).toBeUndefined()
  })
})

describe('Gérer les modifications locales', () => {
  it.each([
    { type: 'cover', cover: 'rose' },
    { type: 'rename', title: 'Ventes' },
  ] as const)(
    'accepte $type pendant un calcul sans interrompre les moteurs ni périmer les résultats',
    async (command) => {
      const { session, dispose } = open()
      session.setInteractive(true)
      dispose.mockClear()
      const before = session.snapshot().doc
      session.markSaved(before, 'local')
      const pending = session.run('a')
      session.dispatch(command)
      expect(session.snapshot()).toMatchObject({ running: 'b', dirty: true, localVersion: undefined })
      await pending
      const { results, doc } = session.snapshot()
      expect(results.a.value).toBe(1)
      expect(doc).toMatchObject(command.type === 'cover' ? { cover: 'rose' } : { title: 'Ventes' })
      session.dispatch(command)
      session.undo()
      expect(session.snapshot().doc).toEqual(before)
      expect(session.snapshot().results).toBe(results)
      session.undo(true)
      expect(session.snapshot().doc).toEqual(doc)
      expect(session.snapshot().results).toBe(results)
      expect(dispose).not.toHaveBeenCalled()
    },
  )

  it('annule une saisie groupée en une seule fois et supprime le rétablissement après une nouvelle édition', () => {
    const { session } = open()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(50)
    try {
      session.markExported()
      expect(session.snapshot().dirty).toBe(false)
      for (const source of ['1', '12']) session.dispatch({ type: 'update', id: 'a', patch: { source } })
      expect(session.snapshot().dirty).toBe(true)
      session.undo()
      expect(session.snapshot().doc).toEqual(sales())
      expect(session.canUndo).toBe(false)
      session.undo(true)
      expect(session.snapshot().doc.cells[0].source).toBe('12')
      session.undo()
      session.dispatch({ type: 'rename', title: 'Avril' })
      expect(session.canRedo).toBe(false)
    } finally {
      clock.mockRestore()
    }
  })

  it('efface les résultats et l’historique tout en conservant le document', async () => {
    const { session } = open()
    session.dispatch({ type: 'rename', title: 'Avril' })
    await session.run()
    const before = session.snapshot()
    session.clear()
    expect(session.snapshot().doc).toEqual(before.doc)
    expect(session.snapshot().results).toEqual({})
    expect(session.snapshot().log).toHaveLength(1)
    expect(session.canUndo).toBe(false)
  })
})

describe('Représenter un tableau sans lancer de code', () => {
  it('limite un changement de présentation aux données prêtes et signale une entrée périmée', async () => {
    const { session, run } = open()
    await session.previewChart('d')
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().results.d.value).toEqual(rows)
    session.dispatch({ type: 'update', id: 'd', patch: { dependsOn: ['b'] } })
    await expect(session.previewChart('d')).rejects.toThrow(/recettes/)
    expect(run).not.toHaveBeenCalled()
    expect(session.snapshot().running).toBeUndefined()
    await session.run('b')
    await session.previewChart('d')
    expect(run).toHaveBeenCalledTimes(1)
    session.dispatch({ type: 'update', id: 'b', patch: { source: 'SELECT 1' } })
    await expect(session.previewChart('d')).rejects.toThrow(/recettes/)
    expect(run).toHaveBeenCalledTimes(1)
  })
  it('ne traite pas un modèle à remplir comme un tableau vide', async () => {
    const { session, run } = open()
    session.dispatch({ type: 'update', id: 'c', patch: { source: '' } })
    await expect(session.run()).rejects.toThrow(/ventes/)
    expect(session.snapshot().results.c.error).toContain('CSV')
    expect(run).not.toHaveBeenCalled()
  })
  it('conserve les autres sorties après annulation et retire le marquage fictif après modification', () => {
    const { session } = open(true)
    session.dispatch({ type: 'rename', title: 'Ventes réelles' })
    session.markExported()
    expect(session.snapshot().example).toBe(false)
    session.undo()
    expect(session.snapshot().results.d.value).toEqual(rows)
  })
})
