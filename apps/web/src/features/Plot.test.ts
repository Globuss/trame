import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { chartConfig } from '@/lib/session'
import { examples, makeCell } from '@/lib/templates'
import { Plot } from './Plot'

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

function render(indicator?: string, values = rows, compare = config.compare) {
  const source = JSON.stringify({ ...config, indicator, compare })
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
    expect(html).toContain('aria-label="Prix · ' + label + ' ' + main + ' €"')
    expect(html).toContain('title="' + label + ' de précédent · ' + baseline + ' €"')
    expect(html).toContain(diff + ' %')
  })

  it('prend la dernière ligne dans son ordre actuel et conserve une valeur nulle', () => {
    const html = render('last', [...rows, { mois: 'Janvier', actuel: 0, précédent: 15 }])
    expect(html).toContain('Dernière valeur 0 €')
    expect(html).toContain('-100 %')
  })

  it('affiche la référence à zéro sans inventer de variation relative', () => {
    const html = render('last', [{ mois: 'Mai', actuel: 5, précédent: 0 }])
    expect(html).toContain('précédent · 0 €')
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
