import { describe, expect, it, vi } from 'vitest'
import type { Cell } from '@trame/domain'
import type { KernelSession } from '@trame/kernels'
import { Session } from './session'
import { blank, makeCell } from './templates'

function open(cells: Cell[]) {
  const run = vi.fn<KernelSession['run']>(async () => ({ value: [{ n: 1 }], stdout: '' }))
  const dispose = vi.fn()
  const session = new Session(blank('Ventes', cells), false, { run, dispose })
  return { session, run, dispose }
}

describe('Actualiser les calculs liés à un fichier', () => {
  it('limite la relance aux consommateurs actifs et à leurs prérequis manquants', async () => {
    const data = makeCell('data', 'ventes', '[{"n":1}]')
    const rates = makeCell('python', 'tarifs', '[{"n": 2}]')
    const other = makeCell('rust', 'autre', '', [rates.id])
    const join = makeCell('sql', 'total', 'SELECT * FROM ventes JOIN tarifs USING(n)', [
      data.id,
      rates.id,
    ])
    const summary = makeCell('typescript', 'resume', 'total.length', [join.id, data.id])
    const disabled = makeCell('python', 'suspendu', 'ventes', [data.id])
    disabled.disabled = true
    const blocked = makeCell('javascript', 'bloque', 'suspendu', [disabled.id, data.id])
    const { session, run } = open([summary, other, join, rates, data, disabled, blocked])
    await session.run(data.id)
    expect(session.refreshPlan(data.id)).toEqual([rates.id, join.id, summary.id])
    expect(run).not.toHaveBeenCalled()
    await session.refreshDependents(data.id)
    expect(run.mock.calls.map(([language]) => language)).toEqual(['python', 'sql', 'typescript'])
    expect(session.refreshPlan(data.id)).toEqual([])

    run.mockClear()
    session.dispatch({ type: 'update', id: data.id, patch: { source: '[{"n":2}]' } })
    await session.run(data.id)
    expect(run).not.toHaveBeenCalled()
    expect(session.refreshPlan(data.id)).toEqual([join.id, summary.id])
    await session.refreshDependents(data.id)
    expect(run.mock.calls.map(([language]) => language)).toEqual(['sql', 'typescript'])
    expect(session.registry.latest(join.id)?.inputs).toEqual([
      { cellId: data.id, revision: 2 },
      { cellId: rates.id, revision: 1 },
    ])
  })

  it('préserve une lecture figée et relance une comparaison avec la dernière version', async () => {
    const data = makeCell('data', 'ventes', '[{"n":1}]')
    const pinned = makeCell('sql', 'archives', 'SELECT * FROM ventes', [data.id])
    const compare = makeCell('sql', 'ecart', 'SELECT * FROM ventes', [data.id])
    const { session, run } = open([data, pinned, compare])
    await session.run(data.id)
    const old = 'SELECT * FROM ventes@v1'
    session.dispatch({ type: 'update', id: pinned.id, patch: { source: old } })
    session.dispatch({
      type: 'update',
      id: compare.id,
      patch: { source: old + ' a CROSS JOIN ventes b' },
    })
    await session.run(pinned.id)
    const previous = session.snapshot().results[pinned.id]
    session.dispatch({ type: 'update', id: data.id, patch: { source: '[{"n":2}]' } })
    await session.run(data.id)
    expect(session.refreshPlan(data.id)).toEqual([compare.id])
    await session.refreshDependents(data.id)
    expect(session.snapshot().results[pinned.id]).toBe(previous)
    expect(run).toHaveBeenCalledTimes(2)
    expect(session.registry.latest(compare.id)?.inputs.map((input) => input.revision)).toEqual([2, 1])
  })

  it('interrompt la série à la première erreur et reprend sans relancer les étapes prêtes', async () => {
    const data = makeCell('data', 'ventes', '[]')
    const read = makeCell('sql', 'lecture', 'SELECT * FROM ventes', [data.id])
    const calc = makeCell('python', 'calcul', 'len(lecture)', [read.id])
    const end = makeCell('typescript', 'resume', 'calcul', [calc.id])
    const { session, run } = open([data, read, calc, end])
    await session.run(data.id)
    run.mockResolvedValueOnce({ value: [], stdout: '' }).mockRejectedValueOnce(new Error('échec'))
    await expect(session.refreshDependents(data.id)).rejects.toThrow(/calcul/)
    expect(session.snapshot().results[end.id]).toBeUndefined()
    expect(session.refreshPlan(data.id)).toEqual([calc.id, end.id])
    await session.refreshDependents(data.id)
    expect(run.mock.calls.map(([language]) => language)).toEqual([
      'sql',
      'python',
      'python',
      'typescript',
    ])
    expect(session.refreshPlan(data.id)).toEqual([])
  })

  it('recharge la source après passage à Podman sans étendre le plan au reste du carnet', async () => {
    const data = makeCell('data', 'ventes', '[{"n":1}]')
    const calc = makeCell('rust', 'calcul', 'fn main() {}', [data.id])
    const other = makeCell('python', 'autre', '1')
    const { session, run, dispose } = open([data, calc, other])
    await session.run(data.id)
    await expect(session.refreshDependents(data.id)).rejects.toMatchObject({ ids: [data.id, calc.id] })
    session.setEnvironment({
      profile: {
        id: 'analyse',
        label: 'Analyse',
        version: 'a'.repeat(64),
        languages: ['rust'],
        timeoutMs: 3000,
        memoryMiB: 64,
        maxFileMiB: 1,
        cpus: 1,
      },
      run,
      dispose,
    })
    expect(session.refreshPlan(data.id)).toEqual([])
    await session.refreshDependents(data.id)
    expect(run).toHaveBeenCalledWith('rust', calc.source, { ventes: [{ n: 1 }] })
    expect(session.registry.latest(calc.id)?.inputs).toEqual([{ cellId: data.id, revision: 2 }])
    await expect(session.refreshDependents(other.id)).rejects.toThrow(/source de données/)
    session.dispatch({ type: 'update', id: data.id, patch: { disabled: true } })
    await expect(session.refreshDependents(data.id)).rejects.toThrow(/Réactivez/)
    expect(run).toHaveBeenCalledOnce()
  })

  it('réutilise le nouvel aperçu Parquet et transmet le bon fichier sans effacer le noyau', async () => {
    const data: Cell = { ...makeCell('data', 'ventes', ''), parquet: true }
    const query = makeCell('sql', 'total', 'SELECT * FROM ventes', [data.id])
    query.engine = 'duckdb'
    const other = makeCell('python', 'autre', '1')
    const { session, run, dispose } = open([data, query, other])
    session.setInteractive(true)
    await session.attachParquet(data, new File(['A'], 'a.parquet'), 0)
    await session.run(query.id)
    await session.run(other.id)
    const previous = session.snapshot().results[other.id]
    const replacement = new File(['B'], 'b.parquet')
    await session.attachParquet(data, replacement, 0)
    run.mockClear()
    dispose.mockClear()
    await session.refreshDependents(data.id)
    expect(run).toHaveBeenCalledOnce()
    expect(run.mock.calls[0][5]?.ventes).toBe(replacement)
    expect(session.registry.latest(query.id)?.inputs).toEqual([{ cellId: data.id, revision: 2 }])
    expect(session.snapshot().results[other.id]).toBe(previous)
    expect(dispose).not.toHaveBeenCalled()
  })

  it('inclut le fichier Parquet dans le contrôle du profil même si son aperçu est prêt', async () => {
    const data: Cell = { ...makeCell('data', 'ventes', ''), parquet: true }
    const calc = makeCell('python', 'calcul', 'ventes', [data.id])
    const { session, run } = open([data, calc])
    await session.attachParquet(data, new File(['A'], 'a.parquet'), 0)
    await expect(session.refreshDependents(data.id)).rejects.toThrow(/Podman.*Python/)
    expect(run).toHaveBeenCalledOnce()
  })
})
