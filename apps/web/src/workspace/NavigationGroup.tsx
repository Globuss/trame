import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

type Props = {
  title: string
  count: number
  current: string
  children: ReactNode
  outline?: boolean
  defaultOpen?: boolean
  selected?: boolean
}

export function NavigationGroup({
  title,
  count,
  current,
  children,
  outline,
  defaultOpen = true,
  selected,
}: Props) {
  const id = useId()
  const [open, toggle] = useState(defaultOpen)
  const list = useRef<HTMLDivElement>(null)
  // Une ouverture depuis la palette doit aussi révéler le carnet dans la liste.
  useLayoutEffect(() => {
    if (selected) toggle(true)
  }, [selected, current])
  function revealCurrent() {
    const parent = list.current
    if (!parent || !open || !parent.clientHeight) return
    const active = parent.querySelector<HTMLElement>('[data-current], [aria-current]')
    if (!active) {
      parent.scrollTop = 0
      return
    }
    const top = active.offsetTop
    if (top < parent.scrollTop) parent.scrollTop = top
    else if (top + active.offsetHeight > parent.scrollTop + parent.clientHeight)
      parent.scrollTop = top + active.offsetHeight - parent.clientHeight
  }
  useLayoutEffect(revealCurrent, [open, current])
  return (
    <nav
      aria-label={title}
      data-open={open ? '' : undefined}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === 'flex-grow') revealCurrent()
      }}
      className={cn(
        'group/section flex min-h-8 max-h-fit flex-col overflow-hidden motion-safe:transition-[flex-grow] motion-safe:duration-200 ease-paper',
        outline
          ? 'mt-2 border-t border-sidebar-line pt-2 min-h-10 data-open:flex-[1_1_0%]'
          : 'data-open:flex-[1.15_1_0%]',
        !open && 'flex-[0_0_0%]',
      )}
    >
      <h2>
        <button
          aria-controls={id}
          aria-expanded={open}
          onClick={() => toggle(!open)}
          className="flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-cell font-semibold text-heading hover:bg-sidebar-hover"
        >
          {title}
          <span className="text-caption font-medium tabular-nums text-sidebar-label">{count}</span>
          <ChevronDown
            aria-hidden="true"
            className="ml-auto size-4 -rotate-90 text-sidebar-label transition-transform duration-200 ease-paper group-data-open/section:rotate-0"
          />
        </button>
      </h2>
      <div
        ref={list}
        id={id}
        inert={!open}
        className={cn(
          'relative min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin] opacity-0 transition-opacity duration-200 group-data-open/section:opacity-100 [&_button:focus-visible]:-outline-offset-2',
          outline &&
            '[&_button]:min-h-8 [@media(max-height:775px)]:[&_button]:min-h-7.5 [&_button]:py-1 [&_button]:text-cell [&_button]:font-normal',
        )}
      >
        {children}
      </div>
    </nav>
  )
}
