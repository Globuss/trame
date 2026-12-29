import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { activeTrigger } from '@/lib/utils'
import { Presence } from '@radix-ui/react-presence'
import { AppWindow, Check, ChevronDown, Eye, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
} from '@/components/ui/dropdown-menu'

const views = {
  edit: { title: 'Édition', icon: Pencil, hint: 'Modifier le texte, les données et les calculs.' },
  read: { title: 'Lecture', icon: Eye, hint: 'Lire les notes et les résultats sans le code.' },
  app: {
    title: 'Application',
    icon: AppWindow,
    hint: 'Remplir le formulaire et actualiser les résultats.',
  },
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
        className="flex items-center gap-1 max-[1100px]:hidden"
      >
        {modes.map((k) => {
          const { icon: Icon, title, hint } = views[k]
          return (
            <Tooltip key={k}>
              <TooltipTrigger asChild>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-pressed={mode === k}
                  aria-description={hint}
                  className="h-9 gap-2 rounded-lg text-cell text-subtle aria-pressed:bg-active aria-pressed:font-semibold aria-pressed:text-primary"
                  onClick={() => change(k)}
                >
                  <Icon />
                  {title}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">{hint}</TooltipContent>
            </Tooltip>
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
            className="bg-active text-primary min-[1100px]:hidden max-[550px]:gap-1 max-[550px]:px-1.5!"
          >
            <Current className="text-primary" />
            <span className="max-[550px]:hidden">{views[mode].title}</span>
            <ChevronDown className="size-3!" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1rem)]">
          {modes.map((k) => {
            const { icon: Icon, title, hint } = views[k]
            return (
              <DropdownMenuItem
                key={k}
                className="items-start py-2.5 [&>svg]:mt-0.5"
                onSelect={() => change(k)}
              >
                <Icon />
                <span className="flex-1 font-medium">
                  {title}
                  <span className="mt-0.5 block text-xs font-normal text-subtle">{hint}</span>
                </span>
                {mode === k && <Check className="ml-auto" />}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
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
          className="absolute inset-y-0 right-0 w-88 max-w-screen -outline-offset-2 overflow-hidden border-l bg-background not-data-open:animate-out fade-out slide-out-to-right-2 animation-duration-150 ease-paper data-open:animate-in fade-in slide-in-from-right-2 data-open:animation-duration-200 max-[1181px]:shadow-flyout"
        >
          {current && (
            <div key={current.type} className="h-full animate-in fade-in duration-150 ease-paper">
              {children(current)}
            </div>
          )}
        </aside>
      </Presence>
    </div>
  )
}
