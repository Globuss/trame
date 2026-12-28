import { cn } from '@/lib/utils'
import { buttonVariants } from './button'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const theme = readFileSync(new URL('../../style.css', import.meta.url), 'utf8')

// Luminance relative sRGB (WCAG 2.2). Vérifier les couleurs de la feuille réelle.
function luminance(token: string) {
  const hex = theme.match(new RegExp('--color-' + token + ':\\s*#([a-f0-9]{3,6});', 'i'))?.[1]
  if (!hex) throw Error('Couleur manquante pour ' + token)
  const rgb = hex.length === 3 ? Array.from(hex, (c) => c + c).join('') : hex
  const channel = (offset: number) => {
    const s = parseInt(rgb.slice(offset, offset + 2), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

function contrast(ink: string, surface: string, minimum: number) {
  const a = luminance(ink),
    b = luminance(surface)
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
  expect(ratio, ink + ' sur ' + surface).toBeGreaterThanOrEqual(minimum)
}

describe('Contraste des tokens de Trame', () => {
  it.each(['background', 'paper', 'active', 'accent', 'canvas', 'muted'])(
    'préserve la lecture sur %s',
    (surface) => {
      for (const ink of [
        'foreground',
        'heading',
        'subtle',
        'muted-foreground',
        'primary',
        'warning',
        'destructive',
      ])
        contrast(ink, surface, 4.5)
      for (const ink of ['ring', 'chart', 'comparison']) contrast(ink, surface, 3)
    },
  )
  it.each(['sidebar', 'sidebar-active', 'sidebar-hover'])(
    'préserve les libellés et les repères sur %s',
    (surface) => {
      for (const token of ['foreground', 'accent', 'code', 'query', 'warning'])
        contrast('sidebar-' + token, surface, 4.5)
      contrast('heading', surface, 4.5)
      contrast('sidebar-label', surface, 4.5)
    },
  )
  it('garde la couleur du texte des boutons quelle que soit la taille du libellé', () => {
    for (const size of ['ui', 'cell', 'caption', 'document', 'metric']) {
      const classes = cn(buttonVariants(), 'text-' + size).split(' ')
      expect(classes).toContain('text-primary-foreground')
      expect(classes).toContain('text-' + size)
    }
  })
  it('distingue les deux sens de variation et le texte de la sélection', () => {
    contrast('positive', 'gain-bg', 4.5)
    contrast('negative', 'loss-bg', 4.5)
    contrast('sidebar-label', 'paper', 4.5)
  })
  it('conserve les contrastes des boutons et du texte sélectionné', () => {
    for (const surface of ['primary', 'destructive', 'heading'])
      contrast('primary-foreground', surface, 4.5)
    contrast('heading', 'selection', 4.5)
  })
  it('préserve la coloration du code et les numéros de ligne', () => {
    for (const ink of ['heading', 'keyword', 'literal', 'identifier', 'primary', 'muted-foreground'])
      contrast(ink, 'editor', 4.5)
  })
})
