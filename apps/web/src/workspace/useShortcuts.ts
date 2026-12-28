import { useEffect, useEffectEvent } from 'react'
import { mobile, type Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

export function useShortcuts({ state: { running }, run }: Workspace, navigation: Navigation) {
  const { overlay, close, setPanel, toggleSide, setOverlay, appMode } = navigation
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (overlay === 'report') {
      if (e.key === 'Escape') close()
      return
    }
    if (e.defaultPrevented || document.querySelector('[role="dialog"],[role="menu"]')) return
    if (e.key === 'Escape' && !overlay) {
      setPanel(undefined)
      if (mobile()) toggleSide(false)
    }
    if (overlay || !(e.ctrlKey || e.metaKey)) return
    if (e.key.toLowerCase() === 'f') {
      e.preventDefault()
      e.stopPropagation()
      setPanel({ type: 'find' })
      if (mobile()) toggleSide(false)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>('aside[aria-label="Détails du carnet"] input')
          ?.select(),
      )
    }
    if (e.key.toLowerCase() === 's') {
      e.preventDefault()
      setOverlay('export')
    }
    if (e.key === 'Enter' && !(e.target as HTMLElement)?.closest('aside,input,select,textarea')) {
      e.preventDefault()
      e.stopPropagation()
      if (!running) run(undefined, e.shiftKey || appMode)
    }
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => handleKey(e)
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
}
