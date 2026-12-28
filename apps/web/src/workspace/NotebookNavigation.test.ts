import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { ariaShortcut } from '@/lib/shortcuts'
import { blank } from '@/lib/templates'
import { BookList } from './BookList'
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
        children: createElement(BookList, { workspace }),
      }),
    )
    expect(html).toContain('aria-expanded="true"')
    expect(html).toContain('aria-label="Couleur du carnet « Ventes » (Orange)"')
    expect(html).toContain('aria-current="page"')
    expect(html).toContain('aria-label="Options du carnet Ventes"')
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
})
