import { describe, expect, it } from 'vitest'
import {
  ariaShortcut,
  globalShortcut,
  isApplePlatform,
  isFormatShortcut,
  shortcutText,
} from './shortcuts'

const command = {
  key: 'k',
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  isComposing: false,
}

describe('Raccourcis du carnet', () => {
  it('reconnaît le formatage même si Option modifie le caractère produit sur Mac', () => {
    const keys = { ...command, altKey: true, shiftKey: true, metaKey: false, code: 'KeyF', key: 'F' }
    expect(shortcutText('format', true)).toBe('⌥ ⇧ F')
    expect(shortcutText('format', false)).toBe('Alt + Maj + F')
    expect(ariaShortcut('format')).toBe('Alt+Shift+F')
    expect(isFormatShortcut(keys)).toBe(true)
    expect(isFormatShortcut({ ...keys, key: 'Ï' })).toBe(true)
    expect(isFormatShortcut({ ...keys, isComposing: true })).toBe(false)
    expect(isFormatShortcut({ ...keys, altKey: false })).toBe(false)
    expect(globalShortcut(keys, false)).toBeUndefined()
  })
  it.each(['MacIntel', 'macOS', 'iPad', 'iPhone'])('reconnaît le clavier Apple %s', (platform) => {
    expect(isApplePlatform(platform)).toBe(true)
  })

  it.each(['Win32', 'Windows', 'Linux x86_64', 'Android', ''])('utilise Ctrl sur %s', (platform) => {
    expect(isApplePlatform(platform)).toBe(false)
  })

  it.each([
    [true, '⌘ K', 'Meta+K', '⌘ ⇧ K', '⌥ I', 'Alt+I'],
    [false, 'Ctrl + K', 'Control+K', 'Ctrl + Maj + K', 'Ctrl + Espace', 'Control+Space'],
  ] as const)(
    'aligne les touches, l’aide et les annonces accessibles (Mac %s)',
    (mac, hint, aria, link, completion, completionAria) => {
      const press = { ...command, metaKey: mac, ctrlKey: !mac }
      expect(shortcutText('commands', mac)).toBe(hint)
      expect(ariaShortcut('commands', mac)).toBe(aria)
      expect(shortcutText('link', mac)).toBe(link)
      expect(shortcutText('completion', mac)).toBe(completion)
      expect(ariaShortcut('completion', mac)).toBe(completionAria)
      expect(globalShortcut(press, mac)).toBe('commands')
      expect(globalShortcut({ ...press, key: 'K' }, mac)).toBe('commands')
      expect(globalShortcut(press, !mac)).toBeUndefined()
      expect(globalShortcut({ ...press, key: 'z' }, mac)).toBe('undo')
      expect(globalShortcut({ ...press, key: 'Z', shiftKey: true }, mac)).toBe('redo')
      expect(globalShortcut({ ...press, key: 'y' }, mac)).toBe(mac ? undefined : 'redo')
      expect(ariaShortcut('undo', mac)).toBe(mac ? 'Meta+Z' : 'Control+Z')
      expect(shortcutText('redo', mac)).toBe(mac ? '⌘ ⇧ Z' : 'Ctrl + Maj + Z')
      expect(globalShortcut({ ...press, key: 'Enter' }, mac)).toBe('run')
      expect(globalShortcut({ ...press, key: 'Enter', shiftKey: true }, mac)).toBe('refresh')
      expect(globalShortcut({ ...press, key: 's' }, mac)).toBe('share')
      expect(globalShortcut({ ...press, key: 'f' }, mac)).toBe('find')
      for (const extra of [
        { shiftKey: true },
        { altKey: true },
        { isComposing: true },
        { defaultPrevented: true },
        { metaKey: true, ctrlKey: true },
        { key: 'b' },
        { key: 'i' },
        { key: ' ' },
      ])
        expect(globalShortcut({ ...press, ...extra }, mac)).toBeUndefined()
    },
  )
})
