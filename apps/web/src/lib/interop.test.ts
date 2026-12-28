import { describe, expect, it, vi } from 'vitest'
import { applyCommand, parseNotebook, serializeNotebook } from '@trame/domain'
import type { KernelSession } from '@trame/kernels'
import { exportRegistry } from './registry-export'
import { Session } from './session'
import { blank, makeCell } from './templates'
import { exportJupyter, importJupyter } from './jupyter'
import { compareVersions } from './versions'

function scenario() {
  const producer = makeCell('python', 'prix', 'def prix(n): return 3 * n')
  const rows = makeCell('data', 'panier', '[{"qte": 4}]')
  const consumer = makeCell('typescript', 'montant', 'tarif(panier[0].qte)', [producer.id, rows.id])
  const binding = { cellId: producer.id, name: 'prix', alias: 'tarif' }
  consumer.bindings = [binding]
  const doc = blank('Commandes', [producer, rows, consumer])
  const run = vi.fn<KernelSession['run']>(async (lang, source) =>
    lang === 'python'
      ? {
          value: 'ne pas transmettre',
          stdout: 'confidentiel',
          functions:
            source === producer.source
              ? [{ name: 'prix', signature: 'prix(n)', documentation: 'privé' }]
              : [],
        }
      : {
          value: 12,
          stdout: '',
          calls: [{ alias: 'tarif', count: 1, arguments: ['number'], result: 'number' }],
        },
  )
  const session = new Session(doc, false, { run, dispose: vi.fn() })
  return { producer, rows, consumer, binding, doc, run, session }
}

describe('Contrats de fonction et provenance de session', () => {
  it('ne transmet que les données et les définitions choisies et ne journalise pas leur contenu', async () => {
    const { producer, rows, consumer, binding, run, session } = scenario()
    await session.run(consumer.id)
    expect(run).toHaveBeenLastCalledWith(
      'typescript',
      consumer.source,
      { panier: [{ qte: 4 }] },
      false,
      [{ ...binding, language: 'python', revision: 1, source: producer.source }],
    )
    expect(session.registry.latest(consumer.id)?.calls).toEqual([
      { ...binding, revision: 1, count: 1, arguments: ['number'], result: 'number' },
    ])
    const exported = exportRegistry(session.registry)
    expect(exported).not.toMatch(/tarif|calls|arguments/)
    expect(JSON.parse(exported)[0]).toMatchObject({
      cellId: consumer.id,
      name: 'montant',
      revision: 1,
      inputs: [
        { cellId: producer.id, revision: 1 },
        { cellId: rows.id, revision: 1 },
      ],
    })
    expect(exported + JSON.stringify(session.snapshot().log)).not.toMatch(
      /qte|privé|confidentiel|transmettre|prix\(n\)|"value"|functions/,
    )
    session.setInteractive(true)
    await session.run(consumer.id)
    expect(session.registry.latest(consumer.id)).toMatchObject({ interactive: true, revision: 2 })
    session.clear()
    expect(exportRegistry(session.registry)).toBe('[]')
  })
  it('ne réutilise pas la fonction d’une version précédente après une redéfinition incompatible', async () => {
    const { producer, consumer, run, session } = scenario()
    await session.run(consumer.id)
    session.dispatch({ type: 'update', id: producer.id, patch: { source: '42' } })
    expect(session.snapshot().results[consumer.id].stale).toBe(true)
    await expect(session.run(consumer.id)).rejects.toThrow(/montant/)
    expect(session.snapshot().results[consumer.id].error).toMatch(/fonction.*prix/)
    expect(run.mock.calls.map((args) => args[0])).toEqual(['python', 'typescript', 'python'])
    expect(session.registry.latest(consumer.id)?.revision).toBe(1)
  })
  it('préserve les liaisons dans Trame et les métadonnées Jupyter, jamais les résultats ni le code injecté', () => {
    const { doc, binding, consumer } = scenario()
    const json = serializeNotebook(doc)
    expect(parseNotebook(json)).toEqual(doc)
    expect(importJupyter(exportJupyter(doc), 'commande.ipynb').doc).toEqual(doc)
    const changed = applyCommand(doc, {
      type: 'update',
      id: consumer.id,
      patch: { bindings: [{ ...binding, alias: 'nouveau' }] },
    }).notebook
    expect(compareVersions(doc, changed)).toMatchObject([{ change: 'Entrées', cell: 'montant' }])
    expect(
      serializeNotebook({
        ...doc,
        cells: doc.cells.map((c) =>
          c.id !== consumer.id ? c : { ...c, bindings: [{ ...binding, source: 'injection' }] },
        ),
      }),
    ).not.toContain('injection')
  })
  it('refuse les doublons, les sources non déclarées ou non Python et les types incompatibles', () => {
    const { doc, binding, consumer, rows } = scenario()
    for (const bindings of [
      [binding, binding],
      [{ ...binding, cellId: 'inconnu' }],
      [{ ...binding, cellId: rows.id }],
      [{ ...binding, alias: 'console' }],
    ])
      expect(() => applyCommand(doc, { type: 'update', id: consumer.id, patch: { bindings } })).toThrow()
    consumer.type = 'sql'
    expect(() => serializeNotebook(doc)).toThrow(/fonctions/)
  })
  it('retire les fonctions déliées sans ouvrir un accès implicite à la valeur de leur source', () => {
    const { doc, producer, consumer, rows } = scenario()
    for (const cmd of [
      { type: 'remove' as const, id: producer.id },
      { type: 'update' as const, id: consumer.id, patch: { dependsOn: [rows.id] } },
      { type: 'convert' as const, id: producer.id, to: 'data' as const, source: '[]', dependsOn: [] },
      {
        type: 'convert' as const,
        id: consumer.id,
        to: 'sql' as const,
        source: 'select 1',
        dependsOn: consumer.dependsOn,
      },
    ]) {
      const after = applyCommand(doc, cmd).notebook.cells.find((c) => c.id === consumer.id)!
      expect(after.bindings).toBeUndefined()
      expect(after.dependsOn).toEqual([rows.id])
    }
  })
})
