import { useEffect, useEffectEvent } from 'react'
import { globalShortcut } from '@/lib/shortcuts'
import { mobile, type Navigation } from './useNavigation'
import type { Workspace } from './useWorkspace'

export function useShortcuts({ state: { running }, run, session }: Workspace, navigation: Navigation) {
  const { overlay, close, openPanel, setPanel, toggleSide, setOverlay, appMode } = navigation
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      (!event.ctrlKey && !event.metaKey && event.key !== 'Escape')
    )
      return
    const escape = event.key === 'Escape'
    // En capture, laisser le graphique fermer son infobulle avant de quitter le rapport.
    if (escape && event.target instanceof Element && event.target.hasAttribute('data-plot-inspecting'))
      return
    if (overlay) {
      if (overlay === 'report' && escape) close()
      return
    }
    const action = globalShortcut(event)
    // Ne jamais parcourir le DOM pendant la saisie ordinaire.
    if (!escape && !action) return
    if (document.querySelector('[role="dialog"], [role="menu"], [data-slot="select-content"]')) return
    const target = event.target instanceof Element ? event.target : null
    if (escape) {
      if (target?.closest('[data-inline-title],[data-inline-settings]')) return
      if (document.querySelector('.cm-tooltip-autocomplete, [role="listbox"]')) return
      setPanel(undefined)
      if (mobile()) toggleSide(false)
      return
    }
    if (action === 'find' && appMode) return
    if (action === 'undo' || action === 'redo') {
      // Garder l’historique natif du champ ou de CodeMirror pendant la saisie.
      if (
        appMode ||
        target?.closest(
          'input,select,textarea,[contenteditable],.cm-editor,[role="combobox"],[data-inline-settings]',
        )
      )
        return
      event.preventDefault()
      if (!event.repeat) session.undo(action === 'redo')
      return
    }
    if (
      (action === 'run' || action === 'refresh') &&
      event.target instanceof Element &&
      event.target.closest('aside,input,select,textarea,[role="combobox"]')
    )
      return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat) return
    switch (action) {
      case 'commands':
        return setOverlay('commands')
      case 'find':
        return openPanel('find')
      case 'share':
        if (!appMode) return setOverlay('export')
        if (!running) setOverlay('report')
        return
      case 'run':
      case 'refresh':
        if (!running) run(undefined, action === 'refresh' || appMode)
    }
  })
  useEffect(() => {
    const key = (event: KeyboardEvent) => handleKey(event)
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
}
