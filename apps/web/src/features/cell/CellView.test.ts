import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { Cell } from '@trame/domain'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session, type Output } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { CellView } from '../CellView'
import { indexCells } from './useCellView'

it('indexe les références dans les deux sens en conservant l’ordre du carnet', () => {
  const source = makeCell('data', 'ventes', '[]')
  const a = makeCell('sql', 'total', 'SELECT * FROM ventes', [source.id])
  const b = makeCell('python', 'compte', 'len(ventes)', [source.id])
  const links = indexCells([a, source, b])
  expect(links.names.get(source.id)).toBe('ventes')
  expect(links.consumers.get(source.id)).toEqual([a, b])
  expect(links.consumers.has(a.id)).toBe(false)
})

function render(cell: Cell, reading: boolean, output?: Output) {
  const session = new Session(blank('Carnet', [cell]), false, { run: vi.fn(), dispose: vi.fn() })
  const state = session.snapshot()
  const noop = () => {}
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(CellView, {
        cell,
        index: 0,
        links: indexCells(state.doc.cells),
        doc: state.doc,
        results: output ? { [cell.id]: output } : {},
        execution: 'idle',
        isolated: false,
        session,
        reading,
        autoFocus: false,
        convert: noop,
        onNext: noop,
        upload: noop,
        run: noop,
        trace: noop,
        assist: noop,
        duplicate: noop,
        remove: noop,
        replace: noop,
        onChart: noop,
        onSql: noop,
        explore: noop,
        useFunction: noop,
      }),
    ),
  )
}

describe('Afficher une cellule sans exposer de code en lecture', () => {
  it('remplace une sortie obsolète par un avis sans afficher la source ni les résultats', () => {
    const cell = makeCell('python', 'rapport', 'contenu_prive()')
    const html = render(cell, true, {
      ms: 1,
      stdout: 'journal privé',
      value: 'ancienne valeur',
      stale: true,
    })
    expect(html).toContain('Résultat à actualiser')
    expect(html).not.toMatch(/contenu_prive|journal privé|ancienne valeur|Exécuter|Configurer/)
  })

  it('affiche la note en lecture sans les actions d’édition', () => {
    const cell = makeCell('markdown', 'introduction', 'Mon **résumé**')
    expect(render(cell, true)).toContain('<strong>résumé</strong>')
    expect(render(cell, true)).not.toContain('Modifier le Markdown')
    expect(render(cell, false)).toContain('Modifier le Markdown')
  })

  it('réserve le chargement du fichier Parquet à l’édition', () => {
    const cell = { ...makeCell('data', 'ventes', ''), parquet: true as const }
    expect(render(cell, true)).toContain('Aucun résultat')
    expect(render(cell, true)).not.toContain('Relier un fichier')
    expect(render(cell, false)).toContain('Relier un fichier Parquet pour ventes')
    expect(render(cell, false)).not.toContain('Modifier les données JSON')
  })

  it('réserve la configuration du graphique vide à l’édition', () => {
    const cell = makeCell('chart', 'ventes', '')
    expect(render(cell, true)).not.toContain('Configurer le graphique')
    expect(render(cell, false)).toContain('Configurer le graphique')
  })
})
