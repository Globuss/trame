import { useCallback, useEffect, useRef, useState } from 'react'
import type { Cell } from '@trame/domain'
import type { Mode } from '@/features/Workspace'
import type { ExtraPanel } from '@/features/ToolsPanel'
import type { UploadTarget } from './fileImport'
import type { Collection, ImportReader } from '@/imports/contract'

type Overlay =
  | 'commands'
  | 'help'
  | 'privacy'
  | 'export'
  | 'report'
  | 'import'
  | { execute: ReadonlySet<string>; target?: string; refresh: boolean }
  | { query: Cell; revision?: number }
  | { title: string; description: string; confirm: string; action: () => void; danger?: boolean }
  | { collection: Collection; target: UploadTarget; reader: ImportReader; replace: boolean }
type Drawer = { type: 'ai' | 'journal' | 'trace' | 'versions' | 'explore' | ExtraPanel; id?: string }
export type Navigation = ReturnType<typeof useNavigation>
export const mobile = () => window.matchMedia('(max-width: 860px)').matches

export function useNavigation() {
  const [side, toggleSide] = useState(() => !mobile())
  const sideBeforeApp = useRef(side)
  const [mode, setMode] = useState<Mode>('edit')
  const reading = mode !== 'edit'
  const appMode = mode === 'app'
  const [panel, setPanel] = useState<Drawer>()
  const [overlay, setOverlay] = useState<Overlay>()
  const [renaming, setRenaming] = useState(false)
  const [focus, setFocus] = useState<string>()
  const notebook = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState('')
  const close = () => setOverlay(undefined)
  const jump = useCallback((id: string, destination?: 'error') => {
    if (mobile()) toggleSide(false)
    if (window.matchMedia('(max-width: 1180px)').matches) setPanel(undefined)
    setActive(id)
    requestAnimationFrame(() => {
      const cell = document.getElementById('cell-' + id)
      const diagnostic = destination === 'error' && cell?.querySelector<HTMLElement>('[data-cell-error]')
      const target = diagnostic || cell
      // Un champ qui vient de s’ouvrir dans la cellule a déjà reçu le focus.
      if (!target?.contains(document.activeElement)) target?.focus({ preventScroll: true })
      target?.scrollIntoView({
        block: diagnostic ? 'center' : 'start',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    })
  }, [])
  function reset(application: boolean) {
    setPanel(undefined)
    setActive('')
    setRenaming(false)
    setFocus(undefined)
    setMode(application ? 'app' : 'edit')
    close()
    if (mobile() || application) toggleSide(false)
    if (notebook.current) notebook.current.scrollTop = 0
  }

  function editCell(id: string) {
    setFocus(id)
    setMode('edit')
    jump(id)
  }

  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 860px)')
    const resize = () => toggleSide(!narrow.matches)
    narrow.addEventListener('change', resize)
    return () => narrow.removeEventListener('change', resize)
  }, [])
  function switchView(next: Mode) {
    if (mode === next) return
    setRenaming(false)
    setFocus(undefined)
    setPanel(undefined)
    if (next === 'app') {
      sideBeforeApp.current = side
      if (notebook.current) notebook.current.scrollTop = 0
      toggleSide(false)
    } else if (mode === 'app' && !mobile()) {
      toggleSide(sideBeforeApp.current)
    }
    setMode(next)
  }
  function openPanel(type: Drawer['type']) {
    setPanel({ type })
    if (mobile()) toggleSide(false)
    if (type === 'find') {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>('aside[aria-label="Détails du carnet"] input')
          ?.select(),
      )
    }
  }
  const togglePanel = (type: Drawer['type']) => {
    setPanel(panel?.type === type ? undefined : { type })
    if (mobile()) toggleSide(false)
  }

  return {
    active,
    setActive,
    renaming,
    setRenaming,
    focus,
    setFocus,
    side,
    toggleSide,
    notebook,
    mode,
    reading,
    appMode,
    switchView,
    jump,
    editCell,
    reset,
    panel,
    setPanel,
    openPanel,
    togglePanel,
    overlay,
    setOverlay,
    close,
  }
}
