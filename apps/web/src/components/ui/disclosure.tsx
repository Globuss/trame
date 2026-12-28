import type { ReactNode } from 'react'
import { Presence } from '@radix-ui/react-presence'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'

// Le navigateur gère le clavier et l’état ouvert. Seul le repère change,
// en ciblant le parent direct pour les arbres de données imbriqués.
export function Summary({
  children,
  leading,
  className,
}: {
  children: ReactNode
  leading?: boolean
  className?: string
}) {
  return (
    <summary
      className={cn(
        'flex min-h-8 list-none items-center gap-2 rounded-md font-medium hover:bg-paper focus-visible:bg-paper [&::-webkit-details-marker]:hidden',
        className,
      )}
    >
      <span className="min-w-0 wrap-anywhere">{children}</span>
      <ChevronRight
        aria-hidden="true"
        className={cn(
          'size-4 text-muted-foreground in-[details[open]>summary]:rotate-90 motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-paper',
          leading ? 'order-first' : 'ml-auto',
        )}
      />
    </summary>
  )
}

// La colonne doit pouvoir rétrécir même si le contenu défile sur plusieurs écrans.
export function Disclosure({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return (
    <div
      id={id}
      className="grid grid-cols-1 grid-rows-[0fr] transition-[grid-template-rows] duration-200 ease-paper data-open:grid-rows-[1fr]"
      data-open={open ? '' : undefined}
      inert={!open}
    >
      <Presence present={open}>
        <div
          className="min-h-0 min-w-0 overflow-clip not-data-open:animate-out fade-out animation-duration-200 ease-paper data-open:animate-in fade-in"
          data-open={open ? '' : undefined}
        >
          {children}
        </div>
      </Presence>
    </div>
  )
}
