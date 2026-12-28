import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import type { Root } from 'mdast'
import { describe, expect, it } from 'vitest'
import type { Notebook } from '@trame/domain'
import {
  buildReplacements,
  describeValue,
  displayValue,
  interpolate,
  references,
  type Outputs,
} from './dynamic'

const doc: Notebook = {
  id: 'suivi',
  schemaVersion: 1,
  title: 'Ventes',
  updatedAt: '2026-03-01T10:00:00Z',
  cells: [
    {
      id: 'p',
      name: 'objectif',
      type: 'parameter',
      source: '{"label":"Total","kind":"number","value":12.5}',
      dependsOn: [],
    },
    {
      id: 'm',
      name: 'synthese',
      type: 'markdown',
      source: 'Total {{ total_ht }}. Total',
      dependsOn: [],
    },
    {
      id: 'a',
      name: 'total_ht',
      type: 'sql',
      source: 'SELECT SUM(Total) FROM ventes',
      dependsOn: ['d'],
    },
    { id: 'd', name: 'ventes', type: 'data', source: '[{"Total":123}]', dependsOn: [] },
    {
      id: 'c',
      name: 'graphe',
      type: 'chart',
      source: '{"title":"Total","x":"mois","y":"Total","kind":"line","unit":"€","compare":""}',
      dependsOn: ['d'],
    },
  ],
}
const result = (value: unknown) => ({ value, stdout: 'trace privée', ms: 1 })

describe('Références Markdown', () => {
  it('relie chaque source connue une seule fois sans ajouter d’entrée exécutable à la note', () => {
    const names = references(
      doc,
      '{{ total_ht }} {{total_ht}} {{objectif}} {{ synthese }} {{inconnu}} {{Ventes}}',
    )
    expect(names.sort()).toEqual(['a', 'p'])
    expect(doc.cells[1].dependsOn).toEqual([])
    expect(references(doc, '{{total-ht}} {{ total ht }} {{1total}}')).toEqual([])
  })

  it('exclut du graphe les exemples de code, les URL et les références au-delà de la limite de rendu', () => {
    const source =
      '**{{ objectif }}** et `{{total_ht}}` [lien](https://example.test/{{ventes}})\n\n```\n{{graphe}}\n```'
    expect(references(doc, source)).toEqual(['p'])
    expect(references(doc, '{{objectif}} '.repeat(4096) + '{{ventes}}')).toEqual(['p'])
  })

  it('affiche la valeur courante du paramètre sans calcul et distingue résultats périmés, absents et en erreur', () => {
    const outputs: Outputs = { p: result(99), a: result(0) }
    expect(displayValue(doc, outputs, 'objectif')).toBe('12,5')
    expect(displayValue(doc, outputs, 'total_ht')).toBe('0')
    expect(displayValue(doc, outputs, 'ventes')).toMatch(/à calculer/)
    expect(displayValue(doc, outputs, 'synthese')).toMatch(/introuvable/)
    expect(displayValue(doc, outputs, 'inconnue')).toMatch(/introuvable/)
    outputs.a = { ...result('ancienne valeur'), stale: true }
    expect(displayValue(doc, outputs, 'total_ht')).toBe('Résultat à calculer (total_ht)')
    outputs.a = { ...result(null), error: 'message privé' }
    expect(displayValue(doc, outputs, 'total_ht')).toBe('Calcul en erreur (total_ht)')
  })

  it('rend le texte injecté littéralement sans créer de HTML, lien, formatage ou nouvelle interpolation', () => {
    const unsafe = '<em>privé</em> [clic](https://example.test/) **gras** {{ objectif }}'
    const html = renderToStaticMarkup(
      createElement(Markdown, {
        remarkPlugins: [interpolate(doc, { a: result(unsafe) })],
        children: '**Total** {{ total_ht }} et `{{objectif}}`.\n\n```\n{{objectif}}\n```',
      }),
    )
    expect(html).toContain('<strong>Total</strong>')
    expect(html).toContain('&lt;em&gt;privé&lt;/em&gt;')
    expect(html).toContain('[clic](https://example.test/) **gras** {{ objectif }}')
    expect(html).toContain('<code>{{objectif}}</code>')
    expect(html).toContain('<pre><code>{{objectif}}')
    expect(html).not.toMatch(/<a |<em>|trace privée|12,5/)
  })

  it('limite les substitutions à 4 096 par note et laisse intacts les attributs des liens', () => {
    const link = {
      type: 'link' as const,
      url: 'https://example.test/{{objectif}}',
      children: [{ type: 'text' as const, value: '{{objectif}}' }],
    }
    const node = { type: 'text' as const, value: '{{objectif}} '.repeat(4096) }
    const root: Root = { type: 'root', children: [{ type: 'paragraph', children: [link, node] }] }
    interpolate(doc, {})()(root)
    expect(link.url).toBe('https://example.test/{{objectif}}')
    expect(link.children[0].value).toBe('12,5')
    expect(node.value).toBe('12,5 '.repeat(4095) + '{{objectif}} ')
  })

  it('résume les tableaux et objets sans en afficher les valeurs et borne les longs textes', () => {
    expect(describeValue([{ secret: 'x' }])).toBe('1 ligne')
    expect(describeValue([{}, {}])).toBe('2 lignes')
    expect(describeValue({ a: 1 })).toBe('1 champ')
    expect(describeValue({ a: 1, b: 2 })).toBe('2 champs')
    expect(describeValue(true)).toBe('Oui')
    expect(describeValue(false)).toBe('Non')
    expect(describeValue(null)).toBe('Sans valeur')
    expect(describeValue('a'.repeat(401))).toMatch(/^a{1,399}…$/)
  })
})

describe('Préparer un remplacement groupé', () => {
  it('respecte la casse et les caractères spéciaux sans modifier les noms ni les cellules configurées', () => {
    const before = JSON.stringify(doc)
    expect(buildReplacements(doc, 'Total', '$&')).toEqual([
      { id: 'm', source: '$& {{ total_ht }}. $&' },
      { id: 'a', source: 'SELECT SUM($&) FROM ventes' },
    ])
    expect(buildReplacements(doc, '{{ total_ht }}', '')).toEqual([{ id: 'm', source: 'Total . Total' }])
    expect(buildReplacements(doc, 'synthese', 'autre')).toEqual([])
    expect(buildReplacements(doc, '', 'xxx')).toEqual([])
    expect(JSON.stringify(doc)).toBe(before)
  })
  it('refuse une expansion excessive avant de construire les nouvelles sources', () => {
    const repeated = { ...doc, cells: [{ ...doc.cells[1], source: 'a'.repeat(9000) }] }
    expect(() => buildReplacements(repeated, 'a', 'b'.repeat(1000))).toThrow(/volumineux/)
  })
})
