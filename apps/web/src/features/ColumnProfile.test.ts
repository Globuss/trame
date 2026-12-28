import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ColumnProfile, profileColumn } from './ColumnProfile'

it('analyse le tableau complet, sans confondre zéro, texte vide et valeur absente', () => {
  expect(
    profileColumn([{ x: 0 }, { x: null }, { x: 2 }, { x: 4 }, { x: 4 }, { x: '' }, {}], 'x'),
  ).toEqual({
    missing: 3,
    distinct: 3,
    numericCount: 4,
    stats: { Minimum: 0, Médiane: 3, Moyenne: 2.5, Maximum: 4 },
  })
  expect(profileColumn([{ x: 2 }, { x: 7 }, { x: 1 }], 'x')).toMatchObject({ stats: { Médiane: 2 } })
})
it('respecte les identifiants, les types mixtes et les valeurs booléennes', () => {
  expect(profileColumn([{ x: false }, { x: '01' }, { x: 1 }, { x: 1 }], 'x')).toEqual({
    missing: 0,
    distinct: 3,
    numericCount: 2,
  })
  expect(profileColumn([{}, {}], 'constructor')).toEqual({ missing: 2, distinct: 0, numericCount: 0 })
  expect(profileColumn([{ x: { id: 1 } }], 'x')).toEqual({
    missing: 0,
    distinct: undefined,
    numericCount: 0,
  })
})

it('calcule les statistiques des nombres majoritaires parmi les valeurs renseignées', () => {
  const rows = [12, 'N/A', 0, null, 3, '', '01', undefined].map((x) => ({ x }))
  expect(profileColumn(rows, 'x')).toEqual({
    missing: 3,
    distinct: 5,
    numericCount: 3,
    stats: { Minimum: 0, Médiane: 3, Moyenne: 5, Maximum: 12 },
  })
})

it('ne transforme ni les booléens ni les nombres non finis en mesures', () => {
  const rows = [4, false, 8, Infinity, NaN, 0, -4].map((x) => ({ x }))
  expect(profileColumn(rows, 'x')).toMatchObject({
    numericCount: 4,
    stats: { Minimum: -4, Médiane: 2, Moyenne: 2, Maximum: 8 },
  })
})

it('précise le nombre de mesures retenues et les limites de l’aperçu', () => {
  const rows = [2, 'N/A', 4, null].map((x) => ({ x }))
  const html = renderToStaticMarkup(createElement(ColumnProfile, { rows, preview: 'CSV' }))
  expect(html).toContain('4 lignes dans l’aperçu CSV uniquement')
  expect(html).toContain('2 sur 4')
  expect(html).toContain('Moyenne')
  expect(html).toContain('Seuls les nombres')
})

it('explique pourquoi les statistiques sont masquées quand les nombres ne dominent pas', () => {
  const rows = [2, 'N/A', null].map((x) => ({ x }))
  const html = renderToStaticMarkup(createElement(ColumnProfile, { rows }))
  expect(html).toContain('1 sur 3')
  expect(html).not.toContain('Moyenne')
  expect(html).toContain('majoritaires parmi les valeurs renseignées')
})
