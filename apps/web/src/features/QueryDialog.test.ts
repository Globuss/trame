import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RevisionRegistry } from '@trame/domain'
import { makeCell } from '@/lib/templates'
import { QueryDialog } from './QueryDialog'
import { SqlVersionField } from './SqlVersionField'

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
  it('distingue le résultat d’un calcul de la version de table de même numéro', () => {
    const { props } = setup()
    const history = props.registry.history(props.table.id)
    const render = (snapshots?: number[], revision?: number) =>
      renderToStaticMarkup(
        createElement(SqlVersionField, { history, latest: 2, snapshots, revision, onChange: vi.fn() }),
      )
    const result = render(undefined, 2)
    expect(result).toContain('Résultat n° 2 du')
    expect(result).toContain('cet onglet')
    expect(result).not.toContain('sauvegarde locale')
    const table = render([2, 1], 2)
    expect(table).toContain('Version 2')
    expect(table).toContain('sauvegarde locale')
    expect(table).not.toContain('Résultat n°')
    expect(render([2, 1])).toContain('Suivre la dernière version (v2)')
    expect(render([], 2)).toContain('Version 2 indisponible')
    expect(render([], 2)).toContain('Historique des données')
  })

  it('compte la vue automatique entière et permet de relire une ancienne révision complète', () => {
    const { props, output } = setup()
    const table = { ...props.table, type: 'sql' as const, engine: 'duckdb' as const }
    const sample = { ...output, view: true as const, revision: 3 }
    props.registry.record({ ...table, view: true }, sample, [])
    const render = (initialRevision?: number) =>
      renderToStaticMarkup(
        createElement(QueryDialog, { ...props, table, output: sample, initialRevision }),
      )
    const current = render()
    expect(current).toContain('Le calcul porte sur toutes les lignes de la vue.')
    expect(current).toContain('SELECT COUNT(*)')
    expect(current).toMatch(/<input [^>]+disabled=""[^>]+value="sqlite"/)
    expect(current).not.toMatch(/Suivre la dernière version|Suivre le dernier résultat|@v|LIMIT/)
    expect(render(1)).toContain('@v1 AS t')
    expect(render(3)).not.toContain('Créer et exécuter')
  })

  it('propose de compter toutes les lignes de la vue DuckDB sans figer son aperçu', () => {
    const { props, output } = setup()
    const table = {
      ...props.table,
      type: 'sql' as const,
      engine: 'duckdb' as const,
      view: true as const,
    }
    const render = (initialRevision?: number) =>
      renderToStaticMarkup(createElement(QueryDialog, { ...props, table, output, initialRevision }))
    const html = render()
    expect(html).toContain('Le calcul porte sur toutes les lignes de la vue.')
    expect(html).toContain('prix_actuel')
    expect(html).toContain('SELECT COUNT(*)')
    expect(html).toContain('FROM &quot;ventes&quot; AS t;')
    expect(html).toMatch(/<input [^>]+disabled=""[^>]+value="sqlite"/)
    expect(html).toMatch(/<input [^>]+checked=""[^>]+value="duckdb"/)
    expect(html).not.toMatch(
      /Suivre la dernière version|Suivre le dernier résultat|@v|LIMIT 50|LIMIT 100/,
    )
    expect(render(1)).not.toContain('Créer et exécuter')
  })

  it('garde le schéma DuckDB d’une table vidée, pour une lecture courante ou historique', () => {
    const { props } = setup()
    const { table, registry } = props
    const writer = makeCell('sql', 'vider', 'DELETE FROM ventes', [table.id])
    writer.engine = 'duckdb'
    const { target } = registry.recordMutation(
      table,
      writer,
      { value: [], ms: 1, emptySchema: [{ name: 'prix_actuel', type: 'DOUBLE' }] },
      [{ cellId: table.id, revision: 2 }],
      'DELETE',
    )
    const output = { value: [], revision: 3, emptySchema: target.emptySchema, ms: 1, stdout: '' }
    const latest = renderToStaticMarkup(createElement(QueryDialog, { ...props, output }))
    expect(latest).toContain('Suivre le dernier résultat (n° 3)')
    expect(latest).toContain('DuckDB conserve les colonnes')
    expect(latest).toContain('prix_actuel')
    expect(latest).toContain('Créer et exécuter')
    expect(latest).not.toContain('SQLite')
    registry.record(table, { value: [{ nouveau: 42 }], ms: 0 }, [])
    const fixed = renderToStaticMarkup(createElement(QueryDialog, { ...props, initialRevision: 3 }))
    expect(fixed).toContain('@v3 AS t')
    expect(fixed).toContain('prix_actuel')
    expect(fixed).not.toContain('nouveau')
  })

  it('suit le dernier résultat par défaut et peut figer ce même résultat', () => {
    const { props, output } = setup()
    const render = (initialRevision?: number) =>
      renderToStaticMarkup(createElement(QueryDialog, { ...props, output, initialRevision }))
    const latest = render()
    expect(latest).toContain('Suivre le dernier résultat (n° 2)')
    expect(latest).toContain('prix_actuel')
    expect(latest).not.toContain('@v')
    expect(render(2)).toContain('@v2 AS t')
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
    expect(html).not.toMatch(/Résultat n° (3|4) du/)
    expect(html).toContain('@v1 AS t')
  })

  it('bloque un résultat expiré sans revenir au dernier', () => {
    const { props, output } = setup()
    props.registry.clear()
    const html = renderToStaticMarkup(
      createElement(QueryDialog, { ...props, output, initialRevision: 1 }),
    )
    expect(html).toContain('Résultat n° 1 indisponible')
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
      expect(html).toContain('SELECT *')
      expect(html).not.toContain('LIMIT')
      expect(html).toMatch(/<input [^>]+disabled=""[^>]+value="sqlite"/)
      expect(html).toMatch(/<input [^>]+checked=""[^>]+value="duckdb"/)
      expect(html).not.toMatch(/Parquet|Suivre la dernière version|Suivre le dernier résultat|@v/)
      expect(render(1)).not.toContain('Créer et exécuter')
    },
  )
})
