import { coverColors, type CoverColor } from '@trame/domain'
import { DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel } from '@/components/ui/dropdown-menu'
import { covers } from '@/lib/covers'
import { cn } from '@/lib/utils'

export function BookCover({ cover }: { cover: CoverColor }) {
  return (
    <svg
      aria-hidden="true"
      className={cn('size-[1.125rem] shrink-0', covers[cover].color)}
      viewBox="0 0 18 20"
      fill="none"
    >
      <rect x="1.5" y="1" width="15" height="18" rx="2.75" fill="currentColor" />
      <path d="M4.6 1v18" stroke="var(--color-heading)" strokeOpacity=".22" />
      <path d="M5.5 1v18" stroke="white" strokeOpacity=".32" />
      <path d="M8 5h5.5" stroke="white" strokeOpacity=".95" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M8 7.6h3.25" stroke="white" strokeOpacity=".6" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

export function CoverChoices({
  selected,
  change,
}: {
  selected: CoverColor
  change: (color: CoverColor) => void
}) {
  return (
    <>
      <DropdownMenuLabel>Couleur du carnet</DropdownMenuLabel>
      <DropdownMenuGroup aria-label="Couleur du carnet" className="flex items-center px-1 pb-1">
        {coverColors.map((cover) => (
          <DropdownMenuItem
            key={cover}
            role="menuitemradio"
            aria-checked={cover === selected}
            aria-label={covers[cover].name}
            title={covers[cover].name}
            textValue={covers[cover].name}
            className="size-8 justify-center rounded-full p-0"
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              const step = event.key === 'ArrowLeft' ? -1 : 1
              const next = (coverColors.indexOf(cover) + step + coverColors.length) % coverColors.length
              event.currentTarget.parentElement
                ?.querySelectorAll<HTMLElement>('[role="menuitemradio"]')
                [next]?.focus()
            }}
            onSelect={() => {
              if (cover !== selected) change(cover)
            }}
          >
            <span
              className={cn(
                'grid size-5 place-items-center rounded-full bg-current',
                covers[cover].color,
                selected === cover && 'ring-1 ring-heading ring-offset-2 ring-offset-popover',
              )}
            >
              {selected === cover && <span className="size-2 rounded-full bg-popover" />}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  )
}
