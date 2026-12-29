import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { ariaShortcut } from '@/lib/shortcuts'
import { blank } from '@/lib/templates'
import { BookList } from './BookList'
import { FirstSteps } from './FirstSteps'
import { NavigationGroup } from './NavigationGroup'
import { Toolbar } from './Toolbar'
import type { Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

vi.mock('@/features/Versions', () => ({ DraftStatus: () => null }))

function notebook() {
  const session = new Session(blank('Ventes'), true, { run: vi.fn(), dispose: vi.fn() })
  return { session, books: [session], state: session.snapshot() } as Workspace
}

function render(content: ReactNode) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, content))
}

describe('Navigation du carnet', () => {
  it('expose séparément la couverture, le carnet actif et les options', () => {
    const workspace = notebook()
    workspace.session.dispatch({ type: 'cover', cover: 'orange' })
    const html = render(
      createElement(NavigationGroup, {
        title: 'Carnets',
        count: 1,
        current: workspace.state.doc.id,
        children: createElement(BookList, { workspace, books: workspace.books }),
      }),
    )
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-label="Couleur du carnet « Ventes » (Orange)"')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain('aria-label="Options du carnet Ventes"')
  })

  it('laisse les exemples techniques accessibles par un bouton et hors du parcours clavier initial', () => {
    const workspace = notebook()
    const html = render(
      createElement(NavigationGroup, {
        title: 'Exemples techniques',
        defaultOpen: false,
        count: 1,
        current: '',
        children: createElement(BookList, { workspace, books: workspace.books }),
      }),
    )
    expect(html).toContain('aria-label="Exemples techniques"')
    expect(html).toMatch(/aria-controls="([^"]+)" aria-expanded="false".*id="\1" inert=""/)
  })

  it('propose les trois parcours du carnet vide et les suspend ensemble pendant la lecture', () => {
    const draw = (busy: boolean) => render(createElement(FirstSteps, { busy, onPick: vi.fn() }))
    const html = draw(false)
    for (const action of ['Importer un fichier', 'Créer un graphique', 'Contrôler un fichier'])
      expect(html).toContain('aria-label="' + action + '"')
    expect(draw(true).match(/<button[^>]*disabled=""/g)).toHaveLength(3)
  })

  it('affiche l’historique avant les outils et respecte la pile de chaque carnet', () => {
    const workspace = notebook()
    const draw = (appMode = false) =>
      render(
        createElement(Toolbar, {
          workspace,
          navigation: { mode: appMode ? 'app' : 'edit', appMode } as Navigation,
        }),
      )
    const disabled = (key: 'undo' | 'redo') => {
      const row = draw()
        .split('<button')
        .find((button) => button.includes('aria-keyshortcuts="' + ariaShortcut(key) + '"'))
      expect(row).toBeDefined()
      return row?.split('>')[0].includes('disabled=')
    }
    const html = draw()
    expect(html).toContain('aria-label="Historique des modifications"')
    expect(html.indexOf('Historique des modifications')).toBeLessThan(html.indexOf('Outils du carnet'))
    expect(disabled('undo')).toBe(true)
    workspace.session.dispatch({ type: 'rename', title: 'Budgets' })
    expect(disabled('undo')).toBe(false)
    expect(disabled('redo')).toBe(true)
    workspace.session.undo()
    expect(disabled('redo')).toBe(false)
    expect(draw(true)).not.toContain('Historique des modifications')
  })

  it('réserve la barre de l’application au retour au carnet, au PDF et aux calculs', () => {
    const workspace = notebook()
    const navigation = { mode: 'app', appMode: true } as Navigation
    const draw = () => render(createElement(Toolbar, { workspace, navigation }))
    const html = draw()
    expect(html).toContain('Retour au carnet')
    expect(html).toContain('Rapport PDF')
    expect(html).toContain('Actualiser')
    expect(html).not.toMatch(
      /Vue du carnet|Partager|Variables|Assistant|Outils du carnet|Afficher la navigation/,
    )
    workspace.state = { ...workspace.state, interactive: true }
    expect(draw()).toContain('Actualiser')
    workspace.state = { ...workspace.state, running: 'calcul' }
    expect(draw()).toContain('Arrêter')
  })
})
