import type { ReactNode } from 'react'
import { Presence } from '@radix-ui/react-presence'

// La grille se replie sans mesurer le contenu. Radix le retire en fin d'animation.
export function Disclosure({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return (
    <div
      id={id}
      className="grid grid-rows-[0fr] transition-[grid-template-rows] duration-200 ease-paper data-open:grid-rows-[1fr]"
      data-open={open ? '' : undefined}
      inert={!open}
    >
      <Presence present={open}>
        <div
          className="min-h-0 overflow-clip not-data-open:animate-out fade-out animation-duration-200 ease-paper data-open:animate-in fade-in"
          data-open={open ? '' : undefined}
        >
          {children}
        </div>
      </Presence>
    </div>
  )
}
