import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'

type Selection = { cellId: string; revision?: number }
type Page = { selection?: Selection; scrollTop?: number; triggerId?: string }

export function useExplorerNavigation(initialId?: string) {
  const [pages, setPages] = useState<Page[]>(() =>
    initialId ? [{}, { selection: { cellId: initialId } }] : [{}],
  )
  const depth = useRef(pages.length)
  const bodyRef = useRef<HTMLDivElement>(null)
  const backRef = useRef<HTMLButtonElement>(null)
  const prefix = useId()
  const selected = pages.at(-1)?.selection

  // Capturer la position au clic évite de suivre le défilement dans React.
  const visit = useCallback(
    (selection: Selection, trigger: HTMLButtonElement) => {
      const previous = {
        selection: selected,
        scrollTop: bodyRef.current?.scrollTop,
        triggerId: trigger.id,
      }
      setPages([...pages.slice(0, -1), previous, { selection }])
    },
    [pages, selected],
  )

  function changeRevision(revision?: number) {
    if (selected) setPages([...pages.slice(0, -1), { selection: { cellId: selected.cellId, revision } }])
  }

  function back(index = pages.length - 2) {
    if (index >= 0) setPages(pages.slice(0, index + 1))
  }

  useLayoutEffect(() => {
    const body = bodyRef.current
    const page = pages.at(-1)
    if (!body || !page || depth.current === pages.length) return
    depth.current = pages.length
    body.scrollTop = page.scrollTop ?? 0
    const trigger = page.triggerId && document.getElementById(page.triggerId)
    // Au retour direct, laisser le clavier virtuel fermé sur mobile.
    const fallback = page.selection ? backRef.current : body
    const target =
      trigger && body.contains(trigger) && !trigger.matches(':disabled') ? trigger : fallback
    target?.focus({ preventScroll: true })
  }, [pages])

  return {
    selected,
    parent: pages.at(-2)?.selection,
    bodyRef,
    backRef,
    prefix,
    visit,
    back,
    changeRevision,
  }
}
