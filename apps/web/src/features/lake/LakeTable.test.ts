import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import type { Comparison } from '@/lake/compareVersions'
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

function renderSource(
  bound: boolean,
  enabled: boolean,
  reading = false,
  missing = false,
  active = false,
) {
  const cell = {
    ...makeCell('data', 'ventes', ''),
    delimited: 'csv' as const,
    lakeId: active ? 'a'.repeat(64) : undefined,
  }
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
  expect(html).not.toContain('a'.repeat(64))
  expect(lake.read).not.toHaveBeenCalled()
  expect(lake.create).not.toHaveBeenCalled()
  return html
}

describe('Copie DuckLake liée au carnet', () => {
  it('propose la copie uniquement pour un fichier et un serveur compatibles en édition', () => {
    const html = renderSource(false, true)
    expect(html).toContain('Activer l’historique des données')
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
    expect(html).not.toContain('Activer l’historique des données')
  })

  it('laisse l’historique accessible sans fichier, même sans clé ni serveur', () => {
    expect(renderSource(false, false, false, true, true)).toContain('Table absente de ce navigateur')
    expect(renderSource(true, true, false, true, true)).toContain('Historique des données')
    expect(renderSource(true, true, true, true, true)).toBe('')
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

function renderRows(table: LakeResult, active = true, comparison?: Comparison) {
  const state = {
    busy: false,
    error: null,
    read: vi.fn(),
    replace: vi.fn(),
    compare: vi.fn(),
    activateTable: vi.fn(),
  }
  const copy = vi.fn()
  const html = renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(LakeExplorer, {
        state,
        snapshot: { table, identity: 'secret', comparison },
        name: 'ventes',
        copy,
        active,
      }),
    ),
  )
  expect(state.read).not.toHaveBeenCalled()
  expect(state.replace).not.toHaveBeenCalled()
  expect(state.compare).not.toHaveBeenCalled()
  expect(state.activateTable).not.toHaveBeenCalled()
  expect(copy).not.toHaveBeenCalled()
  expect(html).not.toContain('secret')
  return html
}

describe('Lecture des versions DuckLake', () => {
  it('distingue la correction du nombre total sans dupliquer l’aperçu ou l’éditeur SQL', () => {
    const html = renderRows({ ...current, changed: 1 })
    expect(html).toContain('1 ligne modifiée dans la version 4')
    expect(html).toMatch(/5\s242\s879 lignes au total/)
    expect(html).toContain('Remplacer une valeur')
    expect(html).toContain('Comparer à la version 1')
    expect(html).toContain('ventes@v4')
    expect(html).not.toMatch(/Interroger la copie|<textarea|LOL|cellule indépendante/)
  })

  it('conserve une étape de consentement pour les anciennes copies et ne copie pas un extrait', () => {
    const html = renderRows(current, false)
    expect(html).toContain('Utiliser dans le carnet')
    expect(html).toContain('LOL')
    expect(html).not.toMatch(/ventes@v4|cellule indépendante/)
    expect(renderRows({ ...current, total: 1 }, false)).toContain('Copier dans une cellule indépendante')
  })

  it('affiche le remplacement vérifié sur toutes les lignes concernées', () => {
    const detail = { previous: 1, column: 'nature', count: 45406, before: 'L', after: 'LOL' }
    const html = renderRows(current, true, detail)
    expect(html).toMatch(/45\s406 lignes modifiées/)
    expect(html).not.toContain('Exemple sur une ligne modifiée')
    expect(html).toContain('Avant (version 1)')
    expect(html).toContain('Après (version 4)')
    expect(html).toContain('>L<')
    expect(html).toContain('>LOL<')
    expect(renderRows(current, true, { ...detail, count: 1 })).toContain('1 ligne modifiée')
  })

  it('réserve la correction à la version courante et respecte le plafond des versions', () => {
    const previous = renderRows({ ...current, version: 1 })
    expect(previous).toContain('lecture seule')
    expect(previous).toContain('ventes@v1')
    expect(previous).not.toMatch(/Remplacer une valeur|Comparer à la/)
    const full = renderRows({
      ...current,
      version: 100,
      versions: Array.from({ length: 100 }, (_, i) => 100 - i),
    })
    expect(full).toContain('limite de 100 versions')
    expect(full).not.toContain('Remplacer une valeur')
  })
})
