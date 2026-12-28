import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { chartConfig } from '@/lib/session'
import { examples, makeCell } from '@/lib/templates'
import { Plot } from './Plot'
import { buildPlot } from './plot/model'

const config = {
  title: 'Prix',
  x: 'mois',
  y: 'actuel',
  compare: 'précédent',
  unit: '€',
  kind: 'bar' as const,
}
const rows = [
  { mois: 'Mars', actuel: 20, précédent: 10 },
  { mois: 'Avril', actuel: 10, précédent: 20 },
  { mois: 'Mai', actuel: 30, précédent: 10 },
]

function render(
  indicator?: string,
  values = rows,
  compare = config.compare,
  kind: 'bar' | 'line' = 'bar',
) {
  const source = JSON.stringify({ ...config, indicator, compare, kind })
  const chart = chartConfig(makeCell('chart', 'prix', source))
  return renderToStaticMarkup(createElement(Plot, { config: chart, rows: values })).replace(
    /[\u00a0\u202f]/g,
    ' ',
  )
}

describe('Choisir l’indicateur principal du graphique', () => {
  it('préserve la somme des graphiques existants et le résultat de l’exemple des ventes', () => {
    expect(render()).toEqual(render('sum'))
    const sales = examples().find((book) => book.cells.some((cell) => cell.name === 'evolution'))!
    const chart = chartConfig(sales.cells.find((cell) => cell.name === 'evolution')!)
    expect(chart.indicator).toBe('sum')
    const data = JSON.parse(sales.cells.find((cell) => cell.name === 'ventes')!.source)
    const html = renderToStaticMarkup(createElement(Plot, { config: chart, rows: data })).replace(
      /[\u00a0\u202f]/g,
      ' ',
    )
    expect(html).toContain('Somme 389 450 €')
    expect(html).toContain('+32,78 %')
  })

  it.each([
    ['sum', 'Somme', '60', '40', '+50'],
    ['average', 'Moyenne', '20', '13,33', '+50'],
    ['last', 'Dernière valeur', '30', '10', '+200'],
  ])('compare les deux séries avec le même calcul pour %s', (metric, label, main, baseline, diff) => {
    const html = render(metric)
    expect(html).toContain('aria-label="Prix, ' + label + ' ' + main + ' €"')
    expect(html).toContain('title="' + label + ' de précédent (' + baseline + ' €)"')
    expect(html).toContain(diff + ' %')
  })

  it('prend la dernière ligne dans son ordre actuel et conserve une valeur nulle', () => {
    const html = render('last', [...rows, { mois: 'Janvier', actuel: 0, précédent: 15 }])
    expect(html).toContain('Dernière valeur 0 €')
    expect(html).toContain('-100 %')
  })

  it('affiche la référence à zéro sans inventer de variation relative', () => {
    const html = render('last', [{ mois: 'Mai', actuel: 5, précédent: 0 }])
    expect(html).toContain('précédent (0 €)')
    expect(html).not.toMatch(/par rapport à|NaN|Infinity|∞/)
    expect(render('average', rows, '')).not.toContain('par rapport à')
  })

  it('masque la synthèse sans retirer de séries ni de titre', () => {
    const html = render('none')
    expect(html).toContain('aria-label="Prix"')
    expect(html).not.toMatch(/<strong|par rapport à|Somme|Moyenne|Dernière valeur/)
    expect(html.match(/<rect /g)).toHaveLength(6)
    expect(html).toContain('actuel')
    expect(html).toContain('précédent')
  })

  it('rejette un indicateur inconnu dans un carnet importé', () => {
    expect(() => render('inconnu')).toThrow(/Configuration du graphique invalide/)
  })
})

describe('Lire le graphique et ses valeurs', () => {
  it('garde la référence lisible et réserve les annotations aux points séparés', () => {
    const html = render('sum', rows, config.compare, 'line')
    expect(html).toContain('par rapport à précédent (40 €)')
    const line = { ...config, kind: 'line' as const, indicator: 'sum' as const }
    const model = (width: number, values = rows) => buildPlot({ config: line, rows: values }, width)
    expect(model(850).showEnds).toBe(true)
    expect(model(850).lastLabels).toEqual(['30 €', '10 €'])
    expect(model(300).showEnds).toBe(false)
    expect(model(850, [rows[0], { ...rows[2], précédent: 29.9 }]).showEnds).toBe(false)
    expect(model(850, rows.slice(0, 1)).showEnds).toBe(false)
  })
  it('distingue la série principale hachurée de la comparaison en pointillés', () => {
    const html = render('last', rows, config.compare, 'line')
    const pattern = html.match(/<pattern id="([^"]+)"/)?.[1]
    expect(pattern).toBeTruthy()
    expect(html).toContain('fill="url(#' + pattern + ')"')
    expect(html).toMatch(/stroke="var\(--color-comparison\)"[^>]*stroke-dasharray=/)
    expect(html).not.toContain('linearGradient')
    expect(render()).not.toContain('<pattern')
  })

  it('ramène les hachures à zéro lorsque la courbe passe sous cet axe', () => {
    const html = render('none', [{ ...rows[0], actuel: -15 }, rows[1]], '', 'line')
    const zero = html.match(/<line [^>]*y1="([^"]+)"[^>]*stroke="var\(--color-muted-foreground\)"/)?.[1]
    const area = html.match(/<path d="([^"]+)" fill="url\(#/)?.[1]
    expect(zero).toBeTruthy()
    expect(
      area
        ?.split('L')
        .slice(1)
        .map((part) => part.split(' ')[1].replace('Z', '')),
    ).toEqual([zero, zero])
  })

  it('préserve les valeurs exactes et les en-têtes pour les lecteurs d’écran', () => {
    const html = render('none', [{ ...rows[0], mois: '2026-03-19', actuel: 0.00012345 }], '', 'line')
    expect(html).toContain('<caption>Prix (€)</caption>')
    expect(html).toContain('<th scope="col">actuel</th>')
    expect(html).toContain('<th scope="row">2026-03-19</th><td>0.00012345</td>')
    expect(html).toContain('19/03/26</text>')
    expect(html).toContain('tabindex="0"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('flèches gauche et droite')
    expect(html).not.toMatch(/<pattern|NaN|Infinity|∞/)
  })
})
