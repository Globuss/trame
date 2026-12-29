import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { LakeExplorer } from './LakeExplorer'
import { LakeTable } from './LakeTable'

vi.mock('@/lake/storage', () => ({
  lake: {
    has: vi.fn(),
    enabled: vi.fn(),
    read: vi.fn(),
    create: vi.fn(),
  },
}))

function renderSource(bound: boolean, enabled: boolean, reading = false, missing = false) {
  const cell = { ...makeCell('data', 'ventes', ''), delimited: 'csv' as const }
  const doc = blank('Ventes', [cell])
  const session = new Session(doc, false, { run: vi.fn(), dispose: vi.fn() })
  if (!missing) {
    vi.spyOn(session, 'hasFile').mockReturnValue(true)
    vi.spyOn(session, 'linkedFile').mockReturnValue(new File(['x\n1'], 'confidentiel.csv'))
  }
  vi.mocked(lake.has).mockImplementation(
    (key) => key === session.localNotebookId + '/' + cell.id && bound,
  )
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  client.setQueryData(['lake', 'enabled'], enabled)
  const view = {
    cell,
    doc,
    session,
    reading,
    editing: false,
    running: false,
    actions: { copyRows: vi.fn() },
  }
  const html = renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(LakeTable, { view })),
  )
  expect(html).not.toContain(doc.id)
  expect(html).not.toContain(session.localNotebookId)
  expect(html).not.toContain(cell.id)
  expect(html).not.toContain('confidentiel.csv')
  expect(lake.read).not.toHaveBeenCalled()
  expect(lake.create).not.toHaveBeenCalled()
  return html
}

describe('Copie DuckLake liée au carnet', () => {
  it('propose la copie uniquement pour un fichier et un serveur compatibles en édition', () => {
    const html = renderSource(false, true)
    expect(html).toContain('Conserver une copie')
    expect(html).toContain('après fermeture')
    expect(renderSource(false, false)).toBe('')
    expect(renderSource(false, true, false, true)).toBe('')
    expect(renderSource(true, true, true)).toBe('')
  })

  it('retrouve la copie après réouverture sans relier le fichier ni interroger la table', () => {
    const html = renderSource(true, true, false, true)
    expect(html).toContain('Ouvrir la copie')
    expect(html).toContain('serveur local')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Conserver une copie')
  })

  it('conserve le point d’accès à une copie quand le serveur a redémarré sans DuckLake', () => {
    expect(renderSource(true, false, false, true)).toContain('Ouvrir la copie')
  })
})

const current: LakeResult = {
  rows: [{ nature: 'LOL' }],
  columns: ['nature'],
  version: 4,
  versions: [4, 1],
  total: 5242879,
}

function renderRows(table: LakeResult, query?: string) {
  const state = { busy: false, error: null, read: vi.fn(), replace: vi.fn() }
  const copy = vi.fn()
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(LakeExplorer, { state, snapshot: { table, query }, name: 'ventes', copy }),
    ),
  )
  expect(state.read).not.toHaveBeenCalled()
  expect(state.replace).not.toHaveBeenCalled()
  expect(copy).not.toHaveBeenCalled()
  return html
}

describe('Lecture des versions DuckLake', () => {
  it('distingue la correction du nombre total et réserve la copie à un résultat SQL', () => {
    const html = renderRows({ ...current, changed: 1 })
    expect(html).toContain('1 ligne modifiée dans la version 4')
    expect(html).toMatch(/5\s242\s879 lignes au total/)
    expect(html).toContain('Remplacer une valeur')
    expect(html).toContain('Formater')
    expect(html).toContain('aria-keyshortcuts="Alt+Shift+F"')
    expect(html).not.toContain('Copier dans le carnet')
    const result = renderRows(current, 'SELECT * FROM donnees LIMIT 1')
    expect(result).toContain('Copier dans le carnet')
    expect(result).toContain('cellule indépendante')
  })
  it('réserve la correction à la version courante et respecte le plafond des versions', () => {
    const previous = renderRows({ ...current, version: 1 })
    expect(previous).toContain('lecture seule')
    expect(previous).not.toContain('Remplacer une valeur')
    const full = renderRows({
      ...current,
      version: 100,
      versions: Array.from({ length: 100 }, (_, i) => 100 - i),
    })
    expect(full).toContain('limite de 100 versions')
    expect(full).not.toContain('Remplacer une valeur')
  })
})
