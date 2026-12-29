import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { schemaChanges } from './ResourceDetails'
import { Explorer } from './Explorer'

function dataSession() {
  const data = makeCell('data', 'ventes', '[{"montant":30}]')
  return new Session(blank('Carnet', [data]), true, { run: vi.fn(), dispose: vi.fn() })
}

function renderExplorer(openDetail = false, session = dataSession(), index = 0) {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Explorer, {
        session,
        initialId: openDetail ? session.snapshot().doc.cells[index].id : undefined,
        close: vi.fn(),
        jump: vi.fn(),
        query: vi.fn(),
        insertCall: vi.fn(),
        copy: vi.fn(),
      }),
    ),
  )
  const region = html.indexOf('role="region"')
  expect(region).toBeGreaterThan(0)
  return { header: html.slice(0, region), body: html.slice(region) }
}

describe('Navigation dans les variables', () => {
  it('montre le schéma même sans lignes et signale les différences entre résultats comparables', () => {
    const cell = makeCell('sql', 'ventes', 'SELECT 1 WHERE FALSE')
    cell.engine = 'duckdb'
    const session = new Session(blank('Carnet', [cell]), false)
    const first = {
      format: 'duckdb' as const,
      columns: [
        { name: 'montant', type: 'BIGINT' },
        { name: 'avant', type: 'DATE' },
      ],
    }
    const second = {
      format: 'duckdb' as const,
      columns: [
        { name: 'montant', type: 'DECIMAL(14,2)' },
        { name: 'apres', type: 'DATE' },
      ],
    }
    for (const schema of [first, second]) session.registry.record(cell, { value: [], ms: 1, schema }, [])
    const { body } = renderExplorer(true, session)
    expect(body).toContain('Schéma de la table')
    expect(body).toContain('Depuis le résultat n° 1')
    expect(body).toContain('De BIGINT à DECIMAL(14,2)')
    expect(body).toContain('Décimal')
    expect(body).toContain('Colonne ajoutée')
    expect(body).toContain('Colonne retirée')
    expect(body).toContain('Interroger le résultat n° 2 en SQL')
    expect(schemaChanges({ ...second, truncated: true }, first)).toEqual([])
    expect(schemaChanges(second, { ...first, format: 'arrow' })).toEqual([])
    expect(schemaChanges({ ...second, format: 'json' }, { ...first, format: 'json' })).toEqual([])
  })

  it('indique le volume fourni à Python même si son résultat est un scalaire', () => {
    const view = makeCell('sql', 'ventes', 'SELECT montant FROM source')
    view.view = true
    view.engine = 'duckdb'
    const python = makeCell('python', 'total', 'ventes.count("*")', [view.id])
    const session = new Session(blank('Carnet', [view, python]), false)
    const schema = { format: 'duckdb' as const, columns: [{ name: 'montant', type: 'BIGINT' }] }
    const lake = { tableId: 'a'.repeat(64), version: 7 }
    session.registry.record(view, { value: [{ montant: 42 }], schema, ms: 1 }, [], { lake })
    session.registry.record(
      python,
      { value: 125, transfer: { name: 'ventes', rows: 125, bytes: 3145728, schema, lake }, ms: 2 },
      [{ cellId: view.id, revision: 1 }],
    )
    const { body } = renderExplorer(true, session, 1)
    expect(body).toContain('125 lignes transmises à Python')
    expect(body).toContain('3 Mio')
    expect(body).toContain('DuckLake a ouvert la version 7')
    expect(body).not.toContain(lake.tableId)
    expect(body).toContain('Vue relue n° 1')
    expect(body).toContain('<code>ventes</code>')
  })

  it('distingue la relecture d’une vue d’une valeur conservée', async () => {
    const view = {
      ...makeCell('sql', 'ventes', 'SELECT 10 AS montant'),
      engine: 'duckdb' as const,
      view: true as const,
    }
    const total = {
      ...makeCell('sql', 'bilan', 'SELECT sum(montant) FROM ventes', [view.id]),
      engine: 'duckdb' as const,
    }
    const session = new Session(blank('Carnet', [view, total]), false, {
      run: async () => ({ value: [{ montant: 10 }], stdout: '' }),
      dispose: vi.fn(),
    })
    await session.run(total.id)
    expect(renderExplorer(true, session, 1).body).toContain('Vue relue n° 1')
  })
  it.each(['automatique', 'explicite'])(
    'interroge la vue DuckDB %s et limite les statistiques et les copies à l’aperçu',
    async (mode) => {
      const view = makeCell('sql', 'ventes', 'SELECT 10 AS montant')
      view.engine = 'duckdb'
      if (mode === 'explicite') view.view = true
      const session = new Session(blank('Carnet', [view]), false, {
        run: async () => ({
          value: [{ montant: 10 }],
          stdout: '',
          ...(mode === 'automatique' && { truncated: true as const }),
        }),
        dispose: vi.fn(),
      })
      await session.run(view.id)
      expect(renderExplorer(false, session).body).toContain('Vue DuckDB')
      const { body } = renderExplorer(true, session)
      expect(body).toContain('Interroger en SQL')
      expect(body).toContain('DuckDB interroge la vue entière.')
      expect(body).toContain('dans l’aperçu de la vue DuckDB uniquement')
      expect(body).toContain('Télécharger le tableau CSV (aperçu de la vue DuckDB)')
      session.dispatch({ type: 'update', id: view.id, patch: { source: 'SELECT 20 AS montant' } })
      const previous = renderExplorer(true, session).body
      expect(previous).toContain('Copier l’aperçu')
      expect(previous).not.toContain('Interroger en SQL')
    },
  )

  it('relie la table modifiée à la version précise de la cellule qui l’a écrite', () => {
    const table = makeCell('data', 'ventes', '[{"montant":30}]')
    const writer = makeCell('sql', 'correction', 'UPDATE ventes SET montant = 31', [table.id])
    writer.engine = 'duckdb'
    const session = new Session(blank('Carnet', [table, writer]), true)
    const { registry } = session
    registry.recordMutation(
      table,
      writer,
      { value: [{ montant: 31 }], ms: 1 },
      [{ cellId: table.id, revision: 1 }],
      'UPDATE',
    )
    const result = renderExplorer(true, session).body
    expect(result).toContain('Modification par la cellule')
    expect(result).toContain('correction')
    expect(result).toContain('-input-' + writer.id + ':1')
    expect(result).toContain('du résultat n° 1 au n° 2')
    expect(result).toContain('montant')
    const receipt = renderExplorer(true, session, 1).body
    expect(receipt).toContain('Table après modification')
    expect(receipt).toContain('-input-' + table.id + ':2')
    expect(receipt).toContain('-input-' + table.id + ':1')
    expect(receipt).toContain('1 ligne au total')
    expect(receipt).not.toMatch(/previousRevision|SET montant|Interroger en SQL/)
  })

  it('distingue l’aperçu d’un CSV lié du fichier complet et de sa version historique', async () => {
    const data = { ...makeCell('data', 'ventes', ''), delimited: 'csv' as const }
    const session = new Session(blank('Carnet', [data]), false, {
      run: async () => ({ value: [{ montant: 10 }], stdout: '' }),
      dispose: vi.fn(),
    })
    await session.attachFile(data, new File(['montant\n10'], 'ventes.csv'), 0)
    expect(renderExplorer(false, session).body).toContain('Aperçu CSV')
    const { body } = renderExplorer(true, session)
    expect(body).toContain('Interroger en SQL')
    expect(body).toContain('dans l’aperçu CSV uniquement')
    expect(body).toContain('Télécharger le tableau CSV (aperçu CSV)')
    expect(body).not.toContain('Parquet')
    session.setInteractive(true)
    const previous = renderExplorer(true, session).body
    expect(previous).toContain('Copier l’aperçu')
    expect(previous).not.toContain('Interroger')
  })

  it('identifie la fonction Rust et réserve son appel à la version active', async () => {
    const rust = makeCell('rust', 'finance', 'pub fn double(n: i32) -> i32 { n * 2 }')
    const session = new Session(blank('Carnet', [rust]))
    session.setEnvironment({
      profile: {
        id: 'analyse',
        label: 'Analyse',
        version: 'a'.repeat(64),
        languages: ['rust', 'typescript'],
        rustFunctions: true,
        timeoutMs: 30000,
        maxFileMiB: 0,
        memoryMiB: 512,
        cpus: 1,
      },
      run: async () => ({
        value: null,
        stdout: '',
        functions: [{ name: 'double', signature: 'double(n: i32) -> i32', documentation: '' }],
      }),
      dispose: vi.fn(),
    })
    await session.run(rust.id)
    expect(renderExplorer(false, session).body).toContain('Fonction Rust de finance')
    const { body } = renderExplorer(true, session)
    expect(body).toContain('Fonctions Rust')
    expect(body).toContain('finance.double(n: i32)')
    expect(body).toContain('Utiliser en TypeScript')
    session.dispatch({ type: 'update', id: rust.id, patch: { source: '42' } })
    expect(renderExplorer(true, session).body).not.toContain('Utiliser en TypeScript')
  })

  it('garde le titre, la fermeture et la recherche en dehors de la liste qui défile', () => {
    const { header, body } = renderExplorer()
    expect(header).toContain('Variables et fonctions')
    expect(header).toContain('aria-label="Fermer le panneau"')
    expect(header).toContain('aria-label="Filtrer les variables et fonctions"')
    expect(body).toContain('tabindex="0"')
    expect(body).toContain('overflow-auto')
    expect(body).toContain('ventes')
  })

  it('affiche le retour avant le détail même en arrivant directement depuis une cellule', () => {
    const { header, body } = renderExplorer(true)
    expect(header).toContain('aria-label="Fermer le panneau"')
    expect(header).toContain('Retour aux variables')
    expect(header).not.toContain('type="search"')
    expect(body).toContain('ventes')
    expect(body).toContain('Interroger en SQL')
    expect(body).toContain('montant')
  })
})

it('situe les types observés dans la version appelée sans afficher les arguments', async () => {
  const fn = makeCell('python', 'tarifs', 'def prix(n): return 1')
  const caller = makeCell('typescript', 'commande', 'tarif("privé")', [fn.id])
  caller.bindings = [{ cellId: fn.id, name: 'prix', alias: 'tarif' }]
  const session = new Session(blank('Test', [fn, caller]), false, {
    dispose: vi.fn(),
    run: async (language) =>
      language === 'python'
        ? {
            value: null,
            stdout: '',
            functions: [{ name: 'prix', signature: 'prix(n)', documentation: '' }],
          }
        : {
            value: 1,
            stdout: '',
            calls: [{ alias: 'tarif', count: 2, arguments: ['string'], result: 'number' }],
          },
  })
  await session.run(caller.id)
  const { body } = renderExplorer(true, session, 1)
  expect(body).toContain('Python dans tarifs')
  expect(body).toContain('2 appels')
  expect(body).toContain('Entrées (texte)')
  expect(body).not.toContain('privé')
})
