// CodeMirror et les commandes du carnet utilisent les mêmes combinaisons.
export function isApplePlatform(platform: string) {
  return /Mac|iPhone|iPad|iPod|iOS/i.test(platform)
}

const browser = globalThis.navigator as
  (Navigator & { userAgentData?: { platform?: string } }) | undefined
export const apple = isApplePlatform(
  browser?.userAgentData?.platform || browser?.platform || browser?.userAgent || '',
)

export const bindings = {
  commands: 'Mod-k',
  undo: 'Mod-z',
  redo: 'Mod-Shift-z',
  find: 'Mod-f',
  share: 'Mod-s',
  run: 'Mod-Enter',
  refresh: 'Mod-Shift-Enter',
  cell: 'Shift-Enter',
  insert: 'Alt-Enter',
  format: 'Alt-Shift-f',
  bold: 'Mod-b',
  italic: 'Mod-i',
  link: 'Mod-Shift-k',
  completion: 'Ctrl-Space',
  source: 'F12',
} as const

export type Shortcut = keyof typeof bindings

function keys(action: Shortcut, mac: boolean) {
  // CodeMirror propose aussi Option I sur Mac, où Ctrl Espace peut changer de clavier.
  const binding = action === 'completion' && mac ? 'Alt-i' : bindings[action]
  return binding.replace('Mod', mac ? 'Meta' : 'Ctrl').split('-')
}

const macLabels: Record<string, string> = { Meta: '⌘', Alt: '⌥', Shift: '⇧' }
const labels: Record<string, string> = { Enter: 'Entrée', Shift: 'Maj', Space: 'Espace' }

export function shortcutText(action: Shortcut, mac = apple) {
  return keys(action, mac)
    .map((key) => (mac && macLabels[key]) || labels[key] || (key.length === 1 ? key.toUpperCase() : key))
    .join(mac ? ' ' : ' + ')
}

export function ariaShortcut(action: Shortcut, mac = apple) {
  return keys(action, mac)
    .map((key) => (key === 'Ctrl' ? 'Control' : key.length === 1 ? key.toUpperCase() : key))
    .join('+')
}

const globalActions = ['commands', 'undo', 'redo', 'find', 'share', 'run', 'refresh'] as const
type KeyPress = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'
>

export function isFormatShortcut(event: KeyPress & { code: string }) {
  // Sur Mac, Option + Maj + F peut produire un caractère spécial dans event.key.
  return (
    !event.defaultPrevented &&
    !event.isComposing &&
    event.altKey &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    (event.code === 'KeyF' || event.key.toLowerCase() === 'f')
  )
}

export function globalShortcut(event: KeyPress, mac = apple) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.altKey ||
    (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)
  )
    return
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
  if (!mac && !event.shiftKey && key === 'y') return 'redo'
  const binding = (event.shiftKey ? 'Mod-Shift-' : 'Mod-') + key
  return globalActions.find((action) => bindings[action] === binding)
}
