import { useId, useRef, useState } from 'react'

export function useCellSettings(initiallyOpen: boolean, reading: boolean) {
  const id = useId()
  const primary = useRef<HTMLButtonElement>(null)
  const origin = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(initiallyOpen && !reading)

  // Ne pas rouvrir un brouillon ni déplacer le focus au retour du mode lecture.
  if (reading && open) setOpen(false)

  const close = () => {
    setOpen(false)
    // Un graphique recalculé peut changer de barre après la validation.
    const button = origin.current
    requestAnimationFrame(() => {
      const target = button?.isConnected ? button : primary.current
      target?.focus()
    })
  }
  const toggle = (button: HTMLButtonElement | null) => {
    origin.current = button
    if (open) close()
    else setOpen(true)
  }
  const state = { 'aria-controls': id, 'aria-expanded': open }
  return {
    id,
    open,
    state,
    button: { ...state, ref: primary, onClick: () => toggle(primary.current) },
    toggle,
    close,
  }
}
