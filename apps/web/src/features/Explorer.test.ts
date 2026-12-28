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

function renderExplorer(openDetail = false, session = dataSession()) {
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Explorer, {
        session,
        initialId: openDetail ? session.snapshot().doc.cells[0].id : undefined,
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
