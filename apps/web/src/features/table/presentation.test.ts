import { columnLabels } from '../labels'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Disclosure } from '@/components/ui/disclosure'
import { TooltipProvider } from '@/components/ui/tooltip'
import { toCsv } from '@/lib/tabular'
import { makeCell } from '@/lib/templates'
import { OutputView } from '../OutputView'
import { sortRows, tableNumber, tableValue } from './presentation'

function render(rows: Record<string, unknown>[], preview?: 'parquet' | 'csv' | 'tsv') {
  const cell = makeCell('data', 'ventes', '')
  if (preview === 'parquet') cell.parquet = true
  else if (preview) cell.delimited = preview
  const noop = () => {}
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(Disclosure, {
        open: true,
        children: createElement(OutputView, {
          cell,
          output: { value: rows, ms: 1, stdout: '' },
          onSql: noop,
          onQuality: noop,
          onChart: preview ? undefined : noop,
          onEdit: preview ? undefined : noop,
        }),
      }),
    ),
  )
}

describe('Présentation des tableaux', () => {
  it('rend les clés lisibles sans fusionner des colonnes distinctes', () => {
    const columns = (...names: string[]) => columnLabels(names.map((name) => ({ name })))
    expect(columns('mois', 'ca_2026', 'hausse_pct')).toEqual(['Mois', 'CA 2026', 'Hausse (%)'])
    expect(columns('ca_2026', 'CA 2026')).toEqual(['ca_2026', 'CA 2026'])
    expect(columns('Écart en €', 'ID', '000012')).toEqual(['Écart en €', 'ID', '000012'])
  })
  it('conserve les clés en édition et leur format métier en lecture', () => {
    const cell = makeCell('sql', 'meilleurs_mois', '')
    const output = { value: [{ ca_2026: 49600 }], ms: 0, stdout: '' }
    const show = (reading: boolean) =>
      renderToStaticMarkup(
        createElement(TooltipProvider, null, createElement(OutputView, { cell, output, reading })),
      )
    expect(show(false)).toContain('>ca_2026</span>')
    expect(show(true)).toContain('>CA 2026</span>')
    expect(show(true)).toContain('title="ca_2026"')
  })
  it('localise les nombres sans perdre de précision ni dérouler les exposants', () => {
    expect(tableNumber(12345.6789)).toBe('12\u202f345,6789')
    for (const n of [
      0,
      -0,
      0.1 + 0.2,
      -1.2345678901234567,
      1.234e-20,
      Number.MIN_VALUE,
      Number.MAX_VALUE,
    ]) {
      const text = tableNumber(n)
      expect(text.length).toBeLessThan(32)
      expect(Number(text.replaceAll('\u202f', '').replace(',', '.'))).toBe(n)
    }
    expect(['001', '', '  ', null, undefined, 0, false].map(tableValue)).toEqual([
      '001',
      'Texte vide',
      'Espaces',
      'Non renseigné',
      'Non renseigné',
      '0',
      'Non',
    ])
  })

  it('trie les nombres bruts et conserve les lignes d’origine pour l’édition et le CSV', () => {
    const rows = [
      { code: '001', prix: 12000.25 },
      { code: '010', prix: 20.5 },
    ]
    const csv = toCsv(rows)
    const sorted = sortRows(rows, { field: 'prix', dir: 1 })
    expect(sorted[0]).toBe(rows[1])
    expect(sorted[1]).toBe(rows[0])
    expect(sortRows(rows, { field: 'prix', dir: -1 })).toEqual(rows)
    expect(render(rows)).toContain('Modifier prix, valeur 12\u202f000,25')
    expect(toCsv(rows)).toBe(csv)
    expect(csv).toContain('001;12000,25')
  })

  it('compte les colonnes sur toutes les pages et sépare les vues des actions', () => {
    const rows = Array.from({ length: 13 }, (_, i) => ({
      nom: 'Article ' + i,
      prix: i,
      ...(i === 12 ? { code: '001' } : {}),
    }))
    const html = render(rows)
    expect(html).toContain('13 lignes, 3 colonnes')
    expect(html).toContain('1 à 12 sur 13')
    expect(html).not.toContain('Article 12')
    expect(html).toContain('aria-label="Page suivante"')
    expect(html).toContain('aria-label="Affichage de ventes"')
    expect(html).toContain('aria-pressed="true">Tableau')
    expect(html).toContain('aria-pressed="false">Courbe')
    expect(html).toContain('aria-label="Créer un graphique"')
    expect(html).toContain('aria-label="Interroger en SQL"')
    expect(html).toContain('aria-label="Télécharger le tableau CSV"')
  })

  it('limite le défilement horizontal aux colonnes, avec les commandes hors de la zone défilante', () => {
    const row = Object.fromEntries(Array.from({ length: 80 }, (_, i) => ['mesure_' + (i + 1), i]))
    const html = render(Array(14).fill(row))
    expect(html).toMatch(/class="grid [^"]*grid-cols-1/)
    const [viewport, footer] = html.split('</table></div>')
    expect(viewport).toContain('14 lignes, 80 colonnes')
    expect(viewport).toContain('aria-label="Colonnes de ventes"')
    expect(viewport).toMatch(/role="region"[^>]*tabindex="0"[^>]*overflow-x-auto/i)
    expect(viewport).toContain('title="mesure_80"')
    expect(viewport).toMatch(
      /aria-label="Modifier mesure_80, valeur 79" aria-haspopup="dialog" aria-expanded="false"/,
    )
    expect(viewport).not.toContain('<textarea')
    expect(footer).toContain('Interroger en SQL')
    expect(footer).toContain('Créer un graphique')
    expect(footer).toContain('Ajouter un contrôle')
    expect(footer).toContain('1 à 12 sur 14')
    expect(footer).toContain('Page suivante')
    expect(footer).toContain('Télécharger le tableau CSV')
  })

  it.each(['parquet', 'csv', 'tsv'] as const)(
    'distingue les dimensions et le téléchargement d’un aperçu %s',
    (format) => {
      const html = render([{ montant: 1250 }], format)
      const label = format === 'parquet' ? 'Parquet' : format.toUpperCase()
      expect(html).toContain('Aperçu ' + label + ' (1 ligne, 1 colonne)')
      expect(html).toContain('Télécharger le tableau CSV (aperçu ' + label + ')')
      expect(html).toContain('Interroger en SQL')
      expect(html).not.toMatch(/Modifier montant|Créer un graphique|Courbe/)
    },
  )
})
