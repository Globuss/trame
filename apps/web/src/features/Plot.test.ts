import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { chartConfig } from '@/lib/session'
import { examples, makeCell } from '@/lib/templates'
import { Plot } from './Plot'
import { plotKey, pointAt } from './plot/interaction'
import { buildPlot } from './plot/model'
import { PlotSeries } from './plot/PlotSeries'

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
    expect(html).toContain('bg-loss-bg text-negative')
  })

  it('distingue une hausse et une valeur stable, même sans la couleur', () => {
    expect(render()).toContain('bg-gain-bg text-positive')
    const stable = render('last', [{ mois: 'Juin', actuel: 10, précédent: 10 }])
    expect(stable).toContain('>0 %</span>')
    expect(stable).not.toMatch(/bg-gain-bg|bg-loss-bg|lucide-arrow/)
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
  it('atteint les extrémités, borne les flèches et laisse le second Échap au rapport', () => {
    const press = (key: string, active?: number) =>
      plotKey(
        { key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false },
        active,
        rows.length,
      )
    expect(press('Home', 2)).toBe(0)
    expect(press('End', 0)).toBe(2)
    expect(press('ArrowRight')).toBe(0)
    expect(press('ArrowRight', 1)).toBe(2)
    expect(press('ArrowRight', 2)).toBe(2)
    expect(press('ArrowLeft')).toBe(2)
    expect(press('ArrowLeft', 1)).toBe(0)
    expect(press('ArrowLeft', 0)).toBe(0)
    expect(press('Escape', 0)).toBe('close')
    expect(press('Escape')).toBeUndefined()
    expect(press('Tab')).toBeUndefined()
  })

  it('respecte les raccourcis du navigateur et du système', () => {
    const key = { key: 'ArrowLeft', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false }
    for (const modifier of ['altKey', 'metaKey', 'ctrlKey', 'shiftKey'])
      expect(plotKey({ ...key, [modifier]: true }, 2, rows.length)).toBeUndefined()
  })

  it.each(['line', 'bar'] as const)('conserve le bon point en %s sur une feuille étroite', (kind) => {
    const values = Array.from({ length: 1_000 }, (_, i) => ({
      mois: 'Vente numéro ' + i,
      actuel: i - 500,
      précédent: 1_000 - i,
    }))
    const model = buildPlot({ config: { ...config, kind }, rows: values }, 185)
    expect(model.labelIndices.length).toBeLessThan(4)
    expect(model.labelIndices.at(-1)).toBe(999)
    for (const i of [0, 1, 500, 998, 999]) expect(pointAt(model, model.X(i))).toBe(i)
    expect(pointAt(model, 0)).toBeUndefined()
    expect(pointAt(model, 185)).toBeUndefined()
    expect(pointAt(model, Number.NaN)).toBeUndefined()
    const single = buildPlot({ config: { ...config, kind }, rows: [rows[0]] }, 185)
    expect(pointAt(single, single.right)).toBe(0)
    expect(pointAt(single, single.left)).toBe(0)
  })

  it.each([Number.MIN_VALUE, 1e40, 1e307, Number.MAX_VALUE])(
    'évite les coordonnées hors cadre et les graduations répétées à ±%s sur petit écran',
    (value) => {
      const model = buildPlot(
        {
          config: { ...config, kind: 'line', compare: '', indicator: 'none' },
          rows: [value, -value].map((actuel, i) => ({ mois: 'Vente numéro ' + i, actuel })),
        },
        185,
      )
      expect(model.left).toBeLessThan(model.right)
      expect(model.right).toBeLessThan(185)
      expect(model.Y(value)).toBeLessThan(model.Y(0))
      expect(model.Y(-value)).toBeGreaterThan(model.Y(0))
      expect(model.ticks).toContain(0)
      expect(model.ticks.every(Number.isFinite)).toBe(true)
      expect(new Set(model.ticks).size).toBe(model.ticks.length)
      expect(model.paths[0]).not.toMatch(/NaN|Infinity/)
    },
  )

  it('imprime la courbe sans le repère ni les données hors écran', () => {
    const model = buildPlot({ config: { ...config, kind: 'line' }, rows }, 800)
    const html = renderToStaticMarkup(createElement(PlotSeries, { model, id: 'courbes', active: 0 }))
    expect(html).toMatch(/<line class="[^"]*print:hidden"/)
    expect(html.match(/<circle [^>]+print:hidden/g)).toHaveLength(2)
    expect(html).toContain('print:animate-none')
    const figure = render('last', rows, config.compare, 'line')
    expect(figure).toContain('print:break-inside-avoid')
    expect(figure).toContain('class="sr-only print:hidden"><table>')
    expect(figure).toContain('aria-keyshortcuts="ArrowLeft ArrowRight Home End Escape"')
    expect(figure).not.toContain('data-plot-inspecting')
  })

  it('conserve les barres imprimables et superpose uniquement la sélection à l’écran', () => {
    const values = [rows[0], { ...rows[1], actuel: -12, précédent: 0 }, rows[2]]
    const model = buildPlot({ config: { ...config, indicator: 'sum' }, rows: values }, 800)
    const bars = (active?: number) =>
      renderToStaticMarkup(createElement(PlotSeries, { model, id: 'barres', active }))
    const idle = bars().match(/<rect [^>]+>/g)!
    const selected = bars(1)
    expect(idle).toHaveLength(6)
    expect(selected.match(/print:opacity-100/g)).toHaveLength(2)
    const highlights = [...selected.matchAll(/<g [^>]*print:hidden[^>]*>(<rect [^>]+>)/g)]
    expect(highlights.map((match) => match[1])).toEqual([idle[1], idle[4]])
    expect(
      selected.replace(/<g [^>]*print:hidden[^>]*><rect [^>]+>/g, '').match(/<rect [^>]+>/g),
    ).toEqual(idle)
  })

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
  it('distingue la courbe continue et son dégradé de la comparaison en tirets', () => {
    const html = render('last', rows, config.compare, 'line')
    const gradient = html.match(/<linearGradient id="([^"]+)"/)?.[1]
    expect(gradient).toBeTruthy()
    expect(html).toContain('fill="url(#' + gradient + ')"')
    expect(html).toMatch(/stroke="var\(--color-chart\)"[^>]*stroke-width="3"/)
    expect(html).toMatch(/stroke="var\(--color-comparison\)"[^>]*stroke-dasharray=/)
    expect(html).not.toContain('<pattern')
    expect(render()).not.toContain('<linearGradient')
    // Deux points terminaux et le halo, quelle que soit la longueur de la série.
    expect(html.match(/<circle /g)).toHaveLength(3)
  })

  it('ramène la surface du dégradé à zéro lorsque la courbe passe sous cet axe', () => {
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

  it('préserve le titre accessible et le montant quand la barre de réglages affiche le titre', () => {
    const html = renderToStaticMarkup(createElement(Plot, { config, rows, externalTitle: true }))
    expect(html).toMatch(/<figcaption[^>]*><div class="sr-only"><span[^>]*>Prix<\/span>/)
    expect(html).toContain('aria-label="Prix, Somme 60')
    expect(html).toContain('<strong')
    expect(render()).not.toMatch(/<figcaption[^>]*><div class="sr-only">/)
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
