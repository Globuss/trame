import { expect, it } from 'vitest'
import { profileColumn } from './ColumnProfile'

it('analyse le tableau complet, sans confondre zéro, texte vide et valeur absente', () => {
  expect(
    profileColumn([{ x: 0 }, { x: null }, { x: 2 }, { x: 4 }, { x: 4 }, { x: '' }, {}], 'x'),
  ).toEqual({ missing: 3, distinct: 3, stats: { Minimum: 0, Médiane: 3, Moyenne: 2.5, Maximum: 4 } })
  expect(profileColumn([{ x: 2 }, { x: 7 }, { x: 1 }], 'x')).toMatchObject({ stats: { Médiane: 2 } })
})
it('respecte les identifiants, les types mixtes et les valeurs booléennes', () => {
  expect(profileColumn([{ x: false }, { x: '01' }, { x: 1 }, { x: 1 }], 'x')).toEqual({
    missing: 0,
    distinct: 3,
  })
  expect(profileColumn([{}, {}], 'constructor')).toEqual({ missing: 2, distinct: 0 })
  expect(profileColumn([{ x: { id: 1 } }], 'x')).toEqual({ missing: 0, distinct: undefined })
})
