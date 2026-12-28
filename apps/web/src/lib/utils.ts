import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Sans ces tailles, la fusion des classes confond text-cell et text-primary-foreground.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['caption', 'cell', 'ui', 'document', 'metric'] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Un élément de menu disparaît à la sélection. Son bouton reste disponible.
export function activeTrigger() {
  if (typeof document === 'undefined') return null
  const active = document.activeElement
  const trigger = active?.closest('[role=menu]')?.getAttribute('aria-labelledby')
  if (trigger) return document.getElementById(trigger)
  return active instanceof HTMLElement && active !== document.body ? active : null
}
