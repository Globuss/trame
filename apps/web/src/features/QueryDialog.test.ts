import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RevisionRegistry } from '@trame/domain'
import { makeCell } from '@/lib/templates'
import { QueryDialog } from './QueryDialog'

// Le portail de Radix nécessite un navigateur. Vérifier son contenu indépendamment.
vi.mock('./Panels', () => ({ Modal: ({ children }: { children: ReactNode }) => children }))

function setup() {
  const registry = new RevisionRegistry()
  const table = makeCell('data', 'ventes', '')
  registry.record(table, { value: [{ ancien_prix: 24 }], ms: 0 }, [])
  const value = [{ prix_actuel: 37 }]
  registry.record(table, { value, ms: 0 }, [])
  const props = { table, registry, create: vi.fn(), close: vi.fn() }
  const output = { value, revision: 2, ms: 0, stdout: '' }
  return { props, output }
}

describe('Version des données dans le formulaire SQL', () => {
  it('suit la dernière par défaut et peut figer cette même version', () => {
    const { props, output } = setup()
    const render = (initialRevision?: number) =>
      renderToStaticMarkup(createElement(QueryDialog, { ...props, output, initialRevision }))
    const latest = render()
    expect(latest).toContain('Suivre la dernière version (v2)')
    expect(latest).toContain('prix_actuel')
    expect(latest).not.toContain('VERSION AS OF')
    expect(render(2)).toContain('VERSION AS OF 2 AS t')
  })

  it('utilise le schéma historique avec une source périmée et écarte les versions incompatibles', () => {
    const { props, output } = setup()
    const { registry, table } = props
    registry.record({ ...table, parquet: true }, { value: [{ x: 1 }], ms: 0 }, [])
    registry.record({ ...table, type: 'python' }, { value: 40, ms: 0 }, [])
    const read = vi.spyOn(registry, 'get')
    const html = renderToStaticMarkup(
      createElement(QueryDialog, { ...props, output: { ...output, stale: true }, initialRevision: 1 }),
    )
    expect(read.mock.calls).toEqual([[table.id, 1]])
    expect(html).toContain('ancien_prix')
    expect(html).not.toContain('prix_actuel')
    expect(html).not.toMatch(/Version (3|4) du/)
    expect(html).toContain('VERSION AS OF 1 AS t')
  })

  it('bloque une version expirée sans revenir à la dernière', () => {
    const { props, output } = setup()
    props.registry.clear()
    const html = renderToStaticMarkup(
      createElement(QueryDialog, { ...props, output, initialRevision: 1 }),
    )
    expect(html).toContain('Version 1 indisponible')
    expect(html).not.toContain('Créer et exécuter')
    expect(html).not.toContain('prix_actuel')
  })

  it.each(['csv', 'tsv'] as const)(
    'impose DuckDB sur le fichier %s complet, sans figer l’aperçu',
    (delimited) => {
      const { props, output } = setup()
      const table = { ...props.table, delimited }
      const render = (initialRevision?: number) =>
        renderToStaticMarkup(createElement(QueryDialog, { ...props, table, output, initialRevision }))
      const html = render()
      expect(html).toContain('Le calcul porte sur le fichier complet.')
      expect(html).toMatch(/<input [^>]+disabled=""[^>]+value="sqlite"/)
      expect(html).toMatch(/<input [^>]+checked=""[^>]+value="duckdb"/)
      expect(html).not.toMatch(/Parquet|Suivre la dernière version|VERSION AS OF/)
      expect(render(1)).not.toContain('Créer et exécuter')
    },
  )
})
