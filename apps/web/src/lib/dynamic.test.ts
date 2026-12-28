import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from 'react-markdown'
import type { Root } from 'mdast'
import { describe, expect, it } from 'vitest'
import type { Notebook } from '@trame/domain'
import { columnReference } from './noteValue'
import { Note } from '../features/OutputView'
import { Report } from '../features/Report'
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

  it('masque la valeur des paramètres désactivés et exclut les branches suspendues du rapport', () => {
    const paused: Notebook = {
      ...doc,
      cells: doc.cells.map((c) => (['d', 'p', 'm'].includes(c.id) ? { ...c, disabled: true } : c)),
    }
    const results = { p: result(99), a: result('ancien total') }
    expect(displayValue(paused, results, 'objectif')).toBe('Cellule désactivée (objectif)')
    const html = renderToStaticMarkup(createElement(Report, { doc: paused, results, close() {} }))
    expect(html).not.toMatch(/ancien total|synthese|objectif|total_ht|Des calculs sont manquants/)
    expect(html).toContain('Ajoutez une note')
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

describe('Citer une valeur de tableau dans une note', () => {
  const rows = [
    { ville: 'Lille', 'Prix TTC': 12.5 },
    { ville: 'Dijon', 'Prix TTC': 0 },
  ]
  const outputs: Outputs = { a: result([{ total: 12.5 }]), d: result(rows) }
  const render = (source: string, results = outputs) =>
    renderToStaticMarkup(createElement(Note, { source, doc, results }))

  it('affiche automatiquement un scalaire unique et sait citer sa taille séparément', () => {
    expect(render('**{{total_ht}}** ({{ total_ht.length }})')).toContain('<strong>12,5</strong> (1)')
    for (const [value, expected] of [
      [0, '0'],
      [false, 'Non'],
      [null, 'Sans valeur'],
      ['0007', '0007'],
    ]) {
      expect(displayValue(doc, { a: result([{ valeur: value }]) }, 'total_ht')).toBe(expected)
    }
    expect(displayValue(doc, { d: result([{ ttc: 9 }]) }, 'ventes')).toBe('9')
  })

  it('conserve le résumé lorsque la ligne ou la colonne serait ambiguë', () => {
    expect(render('{{ventes}} ({{ventes.length}})')).toContain('2 lignes (2)')
    expect(render('{{ventes}}', { d: result([rows[0]]) })).toContain('1 ligne')
    expect(render('{{ventes.ville}}')).toContain('Précisez une ligne')
    expect(render('{{ventes[2].ville}}')).toContain('Ligne 3 introuvable')
    expect(render('{{ventes[0].inconnue}}')).toContain('Colonne introuvable')
    expect(render('{{ventes.length}}', { d: result([]) })).toContain('>0<')
  })

  it('respecte l’ordre du résultat, la casse et les intitulés avec des espaces', () => {
    const source = '{{ total_ht.total }} {{ventes[1].ville}} **{{ventes[0]["Prix TTC"]}}**'
    expect(render(source)).toContain('12,5 Dijon <strong>12,5</strong>')
    expect(references(doc, source)).toEqual(['a', 'd'])
    expect(render('{{ventes[0].Ville}}')).toContain('Colonne introuvable')
    expect(render('{{ventes["Prix TTC"]}}', { d: result([rows[1]]) })).toContain('>0<')
    expect(render('{{ventes["length"]}}', { d: result([{ length: 42 }]) })).toContain('>42<')
    expect(render('{{ventes[1]}}', { d: result([0, 'A']) })).toContain('>A<')
  })

  it('respecte les états des sorties, y compris les aperçus Parquet', () => {
    expect(render('{{ventes[1].ville}}', { d: { ...outputs.d, stale: true } })).toContain('à calculer')
    expect(render('{{ventes.length}}', { d: { ...outputs.d, error: 'privé' } })).toContain('en erreur')
    const file = { ...doc, cells: [{ ...doc.cells[3], parquet: true as const }] }
    expect(displayValue(file, outputs, 'ventes.length')).toBe('2 dans l’aperçu Parquet')
  })

  it('ne parcourt pas les autres lignes pour obtenir un compte ou une valeur ciblée', () => {
    const data = new Array(100_000)
    Object.defineProperty(data, '0', {
      get() {
        throw new Error('lecture inutile de la première ligne')
      },
    })
    data[99_999] = Object.fromEntries(Array.from({ length: 250 }, (_, i) => ['col_' + i, i]))
    const results = { d: result(data) }
    expect(displayValue(doc, results, 'ventes')).toBe('100\u202f000 lignes')
    expect(displayValue(doc, results, 'ventes.length')).toBe('100\u202f000')
    expect(displayValue(doc, results, 'ventes[99999].col_249')).toBe('249')
  })

  it('refuse les expressions, les propriétés héritées et les chemins imbriqués', () => {
    const source = '{{ventes[0].constructor.name}} {{ventes.length()}} {{ventes[0+1].ville}}'
    expect(references(doc, source)).toEqual([])
    expect(render(source)).toContain(source)
    expect(render('{{ventes[0].constructor}}')).toContain('Colonne introuvable')
    expect(displayValue(doc, outputs, 'ventes[1].__proto__')).toContain('Colonne introuvable')
    const accessor = Object.defineProperty({}, 'prix', {
      enumerable: true,
      get() {
        throw new Error('appel inattendu')
      },
    })
    expect(render('{{ventes}} {{ventes.prix}}', { d: result([accessor]) })).toContain(
      'Colonne introuvable',
    )
  })

  it('traite les titres importés et les données comme du texte, même au sein d’une note riche', () => {
    const key = 'CA"]}} [ici](https://example.test/) **danger** {{objectif}} | coût HT'
    const ref = columnReference('ventes', key, 0)
    expect(columnReference('ventes', 'Prix TTC', 0)).toBe('ventes[0]["Prix TTC"]')
    expect(columnReference('ventes', 'ville', 2)).toBe('ventes[2].ville')
    expect(columnReference('ventes', 'length')).toBe('ventes["length"]')
    const text = '<div> {{objectif}} [clic](https://test.invalid) **gras**'
    const source = '**{{' + ref + '}}**'
    const html = render(source, { d: result([{ [key]: text }]) })
    expect(references(doc, source)).toEqual(['d'])
    expect(html).toContain(
      '<strong>&lt;div&gt; {{objectif}} [clic](https://test.invalid) **gras**</strong>',
    )
    expect(html).not.toMatch(/<a |<div>|danger|12,5/)
  })

  it.each([
    [0, '0'],
    [false, 'Non'],
    [true, 'Oui'],
    [null, 'Sans valeur'],
    [0.0000004, '4e-7'],
    [1.23456789, '1,23456789'],
  ] as const)('conserve le scalaire SQL %s dans la note et le rapport imprimable', (value, label) => {
    const results = { ...outputs, a: result([{ total: value }]) }
    const report = {
      ...doc,
      cells: doc.cells.map((c) =>
        c.type === 'markdown'
          ? {
              ...c,
              source:
                'Bilan de {{ventes[0].ville}} ({{ventes[0]["Prix TTC"]}} €). Résultat {{total_ht}}.',
            }
          : c,
      ),
    }
    const html = renderToStaticMarkup(createElement(Report, { doc: report, results, close() {} }))
    const text = 'Bilan de Lille (12,5 €). Résultat ' + label + '.'
    expect(render(report.cells[1].source, results)).toContain(text)
    expect(html).toContain(text)
    expect(html).not.toMatch(/SELECT SUM|trace privée|\{\{ventes/)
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
