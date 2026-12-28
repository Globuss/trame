import { useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import type { Session } from '@/lib/session'
import { safe } from './errors'

type Props = {
  session: Session
  compact?: boolean
  close: (restoreFocus: boolean) => void
}

export function InlineTitle({ session, compact, close }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const finished = useRef(false)
  const initial = session.snapshot().doc.title
  useLayoutEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  function finish(mode: 'blur' | 'submit' | 'cancel') {
    if (finished.current) return
    finished.current = true
    const title = input.current?.value.trim()
    if (mode !== 'cancel' && title && title !== initial)
      safe(() => session.dispatch({ type: 'rename', title }))
    close(mode !== 'blur')
  }

  return (
    <input
      ref={input}
      aria-label="Titre du carnet"
      data-inline-title=""
      defaultValue={initial}
      placeholder="Sans titre"
      maxLength={256}
      className={cn(
        'min-w-0 flex-1 rounded-md bg-background text-heading ring-2 ring-ring/60 selection:bg-active selection:text-primary focus-visible:outline-none',
        compact ? 'mr-1 h-7 px-1.5' : 'w-full px-1.5 tracking-[inherit]',
      )}
      onBlur={() => finish('blur')}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key !== 'Escape' && event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        finish(event.key === 'Enter' ? 'submit' : 'cancel')
      }}
    />
  )
}
