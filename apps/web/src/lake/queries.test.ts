import { describe, expect, it, vi } from 'vitest'
import { parseNotebook, serializeNotebook, type Cell } from '@trame/domain'
import type { LakeResult } from '@trame/execution-contract'
import { Session } from '@/lib/session'
import { exportRegistry } from '@/lib/registry-export'
import { blank, makeCell } from '@/lib/templates'
import type { lake } from './storage'

const tableId = 'c'.repeat(64)
const source: Cell = { ...makeCell('data', 'ventes', ''), delimited: 'csv', lakeId: tableId }
function sql(name: string, text: string, inputs = [source]): Cell {
  return {
    ...makeCell(
      'sql',
      name,
      text,
      inputs.map((c) => c.id),
    ),
    engine: 'duckdb',
  }
}
const latest = sql('courant', 'SELECT nature FROM ventes LIMIT 1')
const pinned = sql('avant', "SELECT nature FROM ventes@v1 WHERE nature <> 'ventes@v2'")
const sample = sql('details', 'SELECT nature AS secteur FROM ventes;')
const count = sql('bilan', 'SELECT COUNT(*) AS nb FROM details', [sample])
function snapshot(version: number): LakeResult {
  return {
    version,
    versions: version === 1 ? [1] : [2, 1],
    rows: [{ nature: version === 1 ? 'L' : 'LOL' }],
    columns: ['nature'],
    total: 5242879,
  }
}
function setup(...cells: Cell[]) {
  const notebook = blank('Versions', [source, ...cells])
  const run = vi.fn()
  const query = vi.fn<typeof lake.query>(async (_key, _identity, version = 2, statement) => {
    const table = snapshot(version)
    if (statement?.includes('COUNT(*)')) return { ...table, rows: [{ nb: table.total }] }
    if (statement?.includes('AS secteur')) return { ...table, truncated: true }
    return table
  })
  const open = (doc = notebook) =>
    new Session(parseNotebook(serializeNotebook(doc)), false, { run, dispose() {} }, 'local', { query })
  return { open, session: open(), query, run }
}
describe('Requêtes sur une table versionnée', () => {
  it('rouvre une version précise sans fichier, sans lire le présent et sans employer le registre de session', async () => {
    const { session, query, run } = setup(pinned)
    expect(query).not.toHaveBeenCalled()
    await session.run(pinned.id)
    expect(query).toHaveBeenCalledExactlyOnceWith(
      'local/' + source.id,
      tableId,
      1,
      'SELECT nature FROM "ventes" WHERE nature <> \'ventes@v2\'',
      'ventes',
      expect.any(AbortSignal),
    )
    expect(session.snapshot().results[pinned.id].value).toEqual([{ nature: 'L' }])
    expect(session.registry.latest(pinned.id)?.lake).toEqual({ tableId, version: 1 })
    expect(JSON.parse(exportRegistry(session.registry))[0].lake).toEqual({ tableId, version: 1 })
    expect(run).not.toHaveBeenCalled()
    expect(session.hasFile(source.id)).toBe(false)
    session.clear()
    await session.run(pinned.id)
    expect(query).toHaveBeenCalledTimes(2)
  })
  it('garde la v1 après correction, recalcule les lectures courantes et transmet la vue complète', async () => {
    const { session, query, run, open } = setup(latest, pinned, sample, count)
    session.activateVersionedTable(source.id, tableId, snapshot(1))
    await session.run(pinned.id)
    await session.run(latest.id)
    await session.run(count.id)
    const result = session.snapshot().results[pinned.id]
    session.activateVersionedTable(source.id, tableId, snapshot(2))
    expect(session.snapshot().results[pinned.id]).toBe(result)
    for (const cell of [latest, sample, count])
      expect(session.snapshot().results[cell.id].stale).toBe(true)
    const restored = open(session.snapshot().doc)
    expect(restored.registry.history()).toHaveLength(0)
    await restored.run()
    const { results } = restored.snapshot()
    expect(results[latest.id].value).toEqual([{ nature: 'LOL' }])
    expect(results[pinned.id].value).toEqual([{ nature: 'L' }])
    expect(results[sample.id].view).toBe(true)
    expect(results[count.id].value).toEqual([{ nb: 5242879 }])
    expect(query.mock.calls.at(-1)?.[3]).toMatch(
      /WITH "details" AS \([\s\S]*nature AS secteur FROM ventes[\s\S]*COUNT\(\*\)/,
    )
    expect(restored.registry.latest(latest.id)?.lake).toEqual({ tableId, version: 2 })
    expect(restored.registry.latest(source.id)?.revision).toBe(1)
    expect(restored.sqlHistory.snapshots(tableId)).toEqual([2, 1])
    expect(run).not.toHaveBeenCalled()
  })
  it('réutilise une vue explicitement figée même si la source courante n’est pas chargée', async () => {
    const view = {
      ...sample,
      view: true as const,
      source: 'SELECT nature AS secteur FROM ventes VERSION AS OF 1',
    }
    const { session, query } = setup(view, count)
    await session.run(count.id)
    expect(query.mock.calls.map((args) => args[2])).toEqual([1, 1])
    expect(query.mock.calls.at(-1)?.[3]).not.toMatch(/LIMIT|VERSION AS OF/)
    expect(session.registry.latest(count.id)?.lake).toEqual({ tableId, version: 1 })
  })
  it('active une copie explicitement, peut revenir au fichier et ne conserve pas le mauvais aperçu après annulation', async () => {
    const file = { ...source, lakeId: undefined }
    const session = new Session(blank('Import', [file, latest]))
    session.activateVersionedTable(file.id, tableId, snapshot(2))
    expect(session.snapshot().doc.cells[0].lakeId).toBe(tableId)
    await expect(session.attachFile(file, new File(['x\n1'], 'autre.csv'), 0)).rejects.toThrow(
      'fichier lié',
    )
    session.undo()
    expect(session.snapshot().results[file.id]).toBeUndefined()
    expect(session.snapshot().doc.cells[0].lakeId).toBeUndefined()
    session.undo(true)
    session.restoreLinkedFile(file.id)
    expect(session.snapshot().doc.cells[0].lakeId).toBeUndefined()
  })
  it('interdit un changement silencieux de table et invalide aussi les lectures fixes après suppression', async () => {
    const { session } = setup(pinned)
    await session.run(pinned.id)
    expect(() => session.restoreLinkedFile(source.id)).toThrow('avant')
    expect(() => session.activateVersionedTable(source.id, 'a'.repeat(64), snapshot(1))).toThrow(
      'autre table',
    )
    session.lostVersionedTable(source.id)
    expect(session.snapshot().results[pinned.id].stale).toBe(true)
    expect(session.sqlHistory.snapshots(tableId)).toEqual([])
  })
  it.each([
    'UPDATE ventes SET nature = 1',
    'SELECT * FROM ventes@v1 JOIN ventes@v2 USING(nature)',
    'SELECT * FROM ventes@v0',
    'SELECT * FROM ventes; SELECT 1',
  ])('refuse avant envoi une requête hors contrat, cas %#', async (text) => {
    const cell = sql('test', text)
    const { session, run, query } = setup(cell)
    session.activateVersionedTable(source.id, tableId, snapshot(2))
    await expect(session.run(cell.id)).rejects.toThrow()
    expect(run).not.toHaveBeenCalled()
    expect(query).not.toHaveBeenCalled()
  })
  it('interrompt la lecture sans publier sa réponse tardive', async () => {
    const { session, query } = setup(pinned)
    let complete!: (result: LakeResult) => void
    query.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve
      }),
    )
    const pending = session.run(pinned.id)
    session.stop()
    expect(query.mock.calls[0][5]?.aborted).toBe(true)
    complete(snapshot(1))
    await pending
    expect(session.registry.history()).toHaveLength(0)
  })
})
