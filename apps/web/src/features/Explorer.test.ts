import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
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
        useFunction: vi.fn(),
        copy: vi.fn(),
      }),
    ),
  )
  const region = html.indexOf('role="region"')
  expect(region).toBeGreaterThan(0)
  return { header: html.slice(0, region), body: html.slice(region) }
}

describe('Navigation dans les variables', () => {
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
