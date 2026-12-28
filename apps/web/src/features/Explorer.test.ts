import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { Explorer } from './Explorer'

function renderExplorer(openDetail = false) {
  const data = makeCell('data', 'ventes', '[{"montant":30}]')
  const session = new Session(blank('Carnet', [data]), true, { run: vi.fn(), dispose: vi.fn() })
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Explorer, {
        session,
        initialId: openDetail ? data.id : undefined,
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
