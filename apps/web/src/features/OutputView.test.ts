import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { makeCell } from '@/lib/templates'
import { TooltipProvider } from '@/components/ui/tooltip'
import { OutputView, Note } from './OutputView'

function render(value: unknown, stale = false) {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(OutputView, {
        cell: makeCell('python', 'resultat', ''),
        output: { value, ms: 0, stdout: '', stale },
      }),
    ),
  )
}

describe('Visualiser une sortie locale', () => {
  it('conserve les valeurs fausses et les zéros', () => {
    expect(render(false)).toContain('>Non</pre>')
    expect(render(0)).toContain('>0</pre>')
    expect(render(null)).toContain('sans sortie')
  })
  it('présente les graphiques et coordonnées uniquement pour des séries compatibles et à jour', () => {
    const rows = [{ site: 'Paris', lat: 48.8, lon: 2.4 }]
    const rendered = render(rows)
    expect(rendered).toContain('Tableau')
    expect(rendered).toContain('Position')
    expect(rendered).toContain('Courbe')
    expect(render(rows, true)).not.toContain('Position')
    expect(render([{ lat: 498, lon: 2.4 }])).not.toContain('Position')
  })
  it('évite de charger les images distantes ou SVG', () => {
    expect(render('data:image/png;base64,AAAA')).toContain('<img')
    expect(render('data:image/svg+xml;base64,AAAA')).not.toContain('<img')
    expect(
      renderToStaticMarkup(createElement(Note, { source: '![Image](https://example.test/visite.png)' })),
    ).not.toContain('<img')
  })
})
