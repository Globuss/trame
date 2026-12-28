import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { Check, Search } from 'lucide-react'
import { Popover } from 'radix-ui'
import { cn } from '@/lib/utils'
import type { SelectOption } from './select'

type Props = {
  options: readonly SelectOption[]
  value: string
  onValueChange: (value: string) => void
}

export function nextOption(
  items: readonly SelectOption[],
  active: number,
  key: string,
  firstVisible = 0,
) {
  const forward = key === 'ArrowDown' || key === 'Home'
  const step = forward ? 1 : -1
  let next = active < 0 ? firstVisible : active + step
  if (key === 'Home') next = 0
  if (key === 'End') next = items.length - 1
  while (items[next]?.disabled) next += step
  return items[next] ? next : active
}

// Radix Select monte aussi les options du menu fermé pour la saisie au clavier.
// Dans les longs historiques, attendre l’ouverture et ne monter que la zone visible.
export function SelectSearch({
  control,
  surface,
  children,
  options,
  value,
  onValueChange,
}: Props & {
  control: ComponentProps<'button'> & { 'aria-label': string }
  surface: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const label = control['aria-label']
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger
        {...control}
        role="combobox"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-slot="select-content"
          aria-label={label}
          align="start"
          sideOffset={4}
          collisionPadding={8}
          className={cn(
            surface,
            'flex max-h-[min(20rem,var(--radix-popover-content-available-height))] w-[max(16rem,var(--radix-popover-trigger-width))] max-w-(--radix-popover-content-available-width) flex-col p-1',
          )}
        >
          <SearchList
            label={label}
            options={options}
            value={value}
            onValueChange={(next) => {
              setOpen(false)
              onValueChange(next)
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function SearchList({ options, value, label, onValueChange }: Props & { label: string }) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [query, search] = useState('')
  const items = useMemo(() => {
    const text = query.trim().toLowerCase()
    return text ? options.filter((o) => o.label.toLowerCase().includes(text)) : options
  }, [options, query])
  const [cursor, move] = useState(() => options.findIndex((o) => o.value === value && !o.disabled))
  const active = cursor < 0 ? items.findIndex((o) => !o.disabled) : cursor
  const [top, scroll] = useState(0)
  const start = Math.max(0, top - 6)
  const end = Math.min(start + 24, items.length)
  const visible = active >= start && active < end
  useLayoutEffect(() => {
    const viewport = list.current
    const height = viewport?.firstElementChild?.getBoundingClientRect().height
    if (!viewport || !height || active < 0) return
    const top = active * height
    if (top < viewport.scrollTop) viewport.scrollTop = top
    if (top + height > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = top + height - viewport.clientHeight
    scroll(Math.floor(viewport.scrollTop / height))
  }, [active, items])

  return (
    <>
      <div className="mb-1 flex shrink-0 items-center gap-2 border-b px-2.5 py-2 text-muted-foreground focus-within:border-ring">
        <Search aria-hidden="true" className="size-4" />
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={visible ? id + '-' + active : undefined}
          aria-label={'Rechercher dans « ' + label + ' »'}
          placeholder="Rechercher…"
          autoComplete="off"
          className="min-w-0 flex-1 text-foreground outline-hidden"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            move(-1)
            scroll(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              if (visible && !items[active].disabled) onValueChange(items[active].value)
              return
            }
            if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
            if (query && (e.key === 'Home' || e.key === 'End')) return
            e.preventDefault()
            move(nextOption(items, visible ? active : -1, e.key, top))
          }}
        />
      </div>
      {!items.length && (
        <p role="status" className="px-2.5 py-2 text-muted-foreground">
          Aucun résultat
        </p>
      )}
      <div
        ref={list}
        id={id}
        role="listbox"
        aria-label={label}
        className="overflow-y-auto overscroll-contain"
        onScroll={(e) => {
          const height = e.currentTarget.firstElementChild?.getBoundingClientRect().height
          if (height) scroll(Math.floor(e.currentTarget.scrollTop / height))
        }}
      >
        {items.slice(start, end).map((option, i) => (
          <div
            id={id + '-' + (start + i)}
            data-slot="select-item"
            role="option"
            key={option.value}
            aria-posinset={start + i + 1}
            aria-setsize={items.length}
            aria-selected={value === option.value}
            aria-disabled={!!option.disabled}
            data-active={start + i === active || undefined}
            title={option.label}
            className="flex h-9 cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 select-none hover:bg-accent aria-selected:bg-active aria-selected:font-medium aria-selected:text-primary aria-disabled:pointer-events-none aria-disabled:opacity-50 data-active:ring-2 data-active:ring-ring data-active:ring-inset"
            style={{
              marginBlockStart: i === 0 ? start * 2.25 + 'rem' : undefined,
              marginBlockEnd: start + i === end - 1 ? (items.length - end) * 2.25 + 'rem' : undefined,
            }}
            onClick={() => {
              if (!option.disabled) onValueChange(option.value)
            }}
          >
            <span className="truncate">{option.label}</span>
            {value === option.value && <Check aria-hidden="true" className="size-4" />}
          </div>
        ))}
      </div>
    </>
  )
}
