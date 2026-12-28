import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EntryForm } from './EntryPopover'
import { parseEntry, sortRows, tableNumber, updateEntry } from './presentation'

function form(initial: number | string) {
  return renderToStaticMarkup(
    createElement(EntryForm, {
      edit: { row: 8, column: 'coût_unitaire', initial },
      apply: () => {},
      close: () => {},
    }),
  )
}

describe('Modification d’une valeur du tableau', () => {
  it('identifie la ligne d’origine et la colonne, avec des actions accessibles au clavier', () => {
    const html = form(10.5)
    expect(html).toContain('Ligne 9 du tableau d’origine')
    expect(html).toContain('>coût_unitaire</label>')
    expect(html).toContain('value="10,5"')
    expect(html).toContain('aria-keyshortcuts="Enter"')
    expect(html).toContain('aria-keyshortcuts="Escape"')
    expect(html).toContain('Annuler')
    expect(html).toContain('Enregistrer')
  })

  it('conserve les longues valeurs, les sauts de ligne et les zéros en tête des champs texte', () => {
    const initial = '00123\n' + 'Long texte '.repeat(300)
    const html = form(initial)
    expect(html).toContain('<textarea')
    expect(html).toContain(initial)
    expect(html).toContain('Maj + Entrée')
    for (const text of ['', '00123', initial]) expect(parseEntry(initial, text)).toBe(text)
  })

  it('accepte les nombres affichés, les virgules, les points et les exposants', () => {
    for (const value of [0, -0.75, 12000.25, 1.4e23, Number.MIN_VALUE])
      expect(parseEntry(1, tableNumber(value))).toBe(value)
    expect(parseEntry(1, '12 000,25')).toBe(12000.25)
    expect(parseEntry(1, '-1.5e-2')).toBe(-0.015)
    for (const invalid of ['', ' ', '1,2.3', '1 23', 'NaN', 'Infinity', '1e500', '0x10'])
      expect(parseEntry(1, invalid)).toBeUndefined()
    expect(form(NaN)).toContain('Saisissez un nombre.')
  })

  it('ne modifie que la ligne choisie après tri et changement de page', () => {
    const rows: Record<string, unknown>[] = Array.from({ length: 10 }, (_, id) => ({ id, prix: id * 3 }))
    const selected = sortRows(rows, { field: 'prix', dir: -1 })[6]
    const entry = { row: rows.indexOf(selected), column: 'prix', initial: 9 }
    const next = JSON.parse(updateEntry(rows, entry, 27.5))
    expect(next).toEqual(rows.map((row) => (row.id === 3 ? { id: 3, prix: 27.5 } : row)))
    expect(rows[3].prix).toBe(9)
  })
})
