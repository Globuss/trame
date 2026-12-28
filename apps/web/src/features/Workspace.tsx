import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { activeTrigger } from '@/lib/utils'
import { Presence } from '@radix-ui/react-presence'
import { AppWindow, Check, ChevronDown, Eye, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
} from '@/components/ui/dropdown-menu'

const views = {
  edit: { title: 'Édition', icon: Pencil },
  read: { title: 'Lecture', icon: Eye },
  app: { title: 'Application', icon: AppWindow },
}
export type Mode = keyof typeof views
const modes = Object.keys(views) as Mode[]

export function ViewSwitcher({ mode, change }: { mode: Mode; change: (mode: Mode) => void }) {
  const Current = views[mode].icon
  return (
    <>
      <div
        role="group"
        aria-label="Vue du carnet"
        className="flex items-center gap-0.5 max-[1000px]:hidden"
      >
        {modes.map((k) => {
          const { icon: Icon, title } = views[k]
          return (
            <Button
              key={k}
              size="sm"
              variant="ghost"
              aria-pressed={mode === k}
              className="text-subtle aria-pressed:bg-secondary aria-pressed:font-semibold aria-pressed:text-heading aria-pressed:[&_svg]:text-primary"
              onClick={() => change(k)}
            >
              <Icon />
              {title}
            </Button>
          )
        })}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            title="Changer de vue"
            aria-label={'Vue ' + views[mode].title}
            className="bg-paper text-heading min-[1000px]:hidden max-[550px]:gap-1 max-[550px]:px-1.5!"
          >
            <Current className="text-primary" />
            <span className="max-[550px]:hidden">{views[mode].title}</span>
            <ChevronDown className="size-3!" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {modes.map((k) => {
            const { icon: Icon, title } = views[k]
            return (
              <DropdownMenuItem key={k} onSelect={() => change(k)}>
                <Icon />
                {title}
                {mode === k && <Check className="ml-auto" />}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

// La reliure identifie le carnet même si son titre est tronqué.
export function Binding({ index }: { index: number }) {
  const inks = ['text-chart', 'text-comparison', 'text-warning', 'text-keyword']
  return (
    <svg viewBox="0 0 16 18" className={inks[index % inks.length]} aria-hidden="true" fill="none">
      <rect x="1.75" y="1" width="12.5" height="16" stroke="currentColor" strokeWidth="1.2" rx="1.5" />
      <path d="M3 1h2.5v16H3q-1 0-1-1V2q0-1 1-1" fill="currentColor" />
      <path d="M7.5 5h4.5" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

// Le panneau peut finir sa sortie sans rester interactif ni conserver les données après fermeture.
export function DetailPane<T extends { type: string }>({
  panel,
  children,
}: {
  panel?: T
  children: (current: T) => ReactNode
}) {
  const [last, remember] = useState(panel)
  if (panel && last !== panel) remember(panel)
  const current = panel ?? last
  const pane = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const inside = pane.current?.contains(document.activeElement)
    if (panel && !inside) {
      opener.current = activeTrigger()
      // Presence monte le contenu au rendu suivant. Respecter le focus des champs de recherche.
      const frame = requestAnimationFrame(() => {
        if (
          !pane.current?.contains(document.activeElement) &&
          !document.querySelector('[role="dialog"]')
        )
          pane.current?.focus({ preventScroll: true })
      })
      return () => cancelAnimationFrame(frame)
    } else if (!panel) {
      if (inside || document.activeElement === document.body)
        opener.current?.focus({ preventScroll: true })
      opener.current = null
    }
  }, [panel])
  return (
    <div
      className="relative w-0 shrink-0 transition-[width] duration-200 ease-paper data-open:w-[min(22rem,100%)] max-[1181px]:absolute max-[1181px]:inset-y-0 max-[1181px]:right-0 max-[1181px]:z-25 max-[1181px]:w-[min(22rem,100%)]"
      data-open={panel ? '' : undefined}
      inert={!panel}
      aria-hidden={!panel}
    >
      <Presence present={!!panel}>
        <aside
          ref={pane}
          tabIndex={-1}
          aria-label="Détails du carnet"
          data-open={panel ? '' : undefined}
          className="absolute inset-y-0 right-0 w-88 max-w-screen -outline-offset-2 overflow-auto overscroll-contain border-l bg-background not-data-open:animate-out fade-out slide-out-to-right-2 animation-duration-150 ease-paper data-open:animate-in fade-in slide-in-from-right-2 data-open:animation-duration-200 max-[1181px]:shadow-flyout"
        >
          {current && (
            <div key={current.type} className="animate-in fade-in duration-150 ease-paper">
              {children(current)}
            </div>
          )}
        </aside>
      </Presence>
    </div>
  )
}
