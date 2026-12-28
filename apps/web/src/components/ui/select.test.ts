import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { Select } from './select'
import { nextOption } from './select-search'

const choices = [
  { value: '', label: 'Suivre la dernière version' },
  { value: '1', label: 'Version 1 indisponible', disabled: true },
  { value: '2', label: 'Version 2' },
]

function render(props: Partial<ComponentProps<typeof Select>> = {}) {
  return renderToStaticMarkup(
    createElement(
      'form',
      null,
      createElement(Select, {
        label: 'Version des données',
        options: choices,
        value: '',
        onValueChange: vi.fn(),
        ...props,
      }),
    ),
  )
}

describe('Sélecteurs de Trame', () => {
  it('conserve le libellé et la valeur vide, sans bouton de soumission ni perte du parcours clavier', () => {
    const form = render({ 'aria-describedby': 'aide' })
    const button = form.match(/<button[^>]+>/)?.[0]
    expect(button).toContain('type="button"')
    expect(button).toContain('role="combobox"')
    expect(button).toContain('aria-label="Version des données"')
    expect(button).toContain('aria-describedby="aide"')
    expect(button).not.toContain('tabindex="-1"')
    expect(form).toContain('Suivre la dernière version')
    expect(render({ value: '1' })).toContain('Version 1 indisponible')
    expect(render({ disabled: true })).toMatch(/<button[^>]+disabled=""/)
  })

  it('garde le choix courant lors du rendu initial sans dérouler les 2 000 versions', () => {
    const options = Array.from({ length: 2000 }, (_, i) => ({
      value: String(i),
      label: 'Résultat ' + i,
    }))
    const form = render({ options, value: '1750' })
    expect(form).toContain('Résultat 1750')
    expect(form).not.toContain('Résultat 1749')
    expect(form).toMatch(/<button[^>]+role="combobox"/)
    expect(form).not.toContain('tabindex="-1"')
  })

  it('saute les choix désactivés et respecte les limites de la liste à la recherche', () => {
    expect(nextOption(choices, 0, 'ArrowDown')).toBe(2)
    expect(nextOption(choices, 2, 'ArrowUp')).toBe(0)
    expect(nextOption(choices, 2, 'ArrowDown')).toBe(2)
    expect(nextOption(choices, -1, 'ArrowDown', 1)).toBe(2)
    expect(nextOption(choices, -1, 'End')).toBe(2)
    expect(nextOption(choices, 2, 'Home')).toBe(0)
    expect(nextOption([], -1, 'ArrowDown')).toBe(-1)
  })
})
