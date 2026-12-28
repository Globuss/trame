import { useId } from 'react'
import { Select as SelectPrimitive } from 'radix-ui'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SelectSearch } from './select-search'

export type SelectOption = { value: string; label: string; disabled?: boolean }

type Props = {
  label: string
  hideLabel?: boolean
  'aria-label'?: string
  'aria-describedby'?: string
  value: string
  options: readonly SelectOption[]
  onValueChange: (value: string) => void
  disabled?: boolean
  className?: string
}

const trigger =
  'group/select flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-2.5 text-left text-ui font-normal text-secondary-foreground outline-hidden enabled:hover:border-muted-foreground enabled:hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-expanded:border-ring disabled:cursor-default disabled:bg-muted disabled:opacity-60'
const chevron =
  'size-4 shrink-0 text-muted-foreground group-aria-expanded/select:rotate-180 group-aria-expanded/select:text-primary motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-paper'
const surface =
  'z-50 overflow-hidden rounded-lg border bg-popover text-ui text-popover-foreground shadow-flyout motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out fade-in-0 fade-out-0 data-[state=open]:animation-duration-160 data-[state=open]:ease-paper data-[state=closed]:animation-duration-110 data-[state=closed]:ease-in data-[state=closed]:pointer-events-none! data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1'
const scroll = 'flex h-6 items-center justify-center bg-popover text-muted-foreground'

export function Select({
  label,
  hideLabel,
  value,
  options,
  onValueChange,
  disabled,
  className,
  'aria-label': accessibleLabel,
  'aria-describedby': description,
}: Props) {
  const id = useId()
  const selected = options.find((option) => option.value === value)
  const control = {
    id,
    disabled: disabled || !options.length,
    'aria-label': accessibleLabel ?? label,
    'aria-describedby': description,
    'data-slot': 'select-trigger',
    className: trigger,
  }
  const caption = selected?.label ?? (value || 'Choisir…')
  const icon = <ChevronDown aria-hidden="true" className={chevron} />
  return (
    <div data-slot="select-field" className={cn('min-w-0 text-ui', className)}>
      {!hideLabel && (
        <label className="mb-1.5 block font-medium wrap-anywhere" htmlFor={id}>
          {label}
        </label>
      )}
      {options.length > 40 ? (
        <SelectSearch
          control={control}
          surface={surface}
          value={value}
          options={options}
          onValueChange={onValueChange}
        >
          <span className="truncate">{caption}</span>
          {icon}
        </SelectSearch>
      ) : (
        // Radix réserve la chaîne vide. Le préfixe commun préserve les valeurs du carnet.
        <SelectPrimitive.Root
          disabled={control.disabled}
          value={'v:' + value}
          onValueChange={(key) => {
            if (key.startsWith('v:')) onValueChange(key.slice(2))
          }}
        >
          <SelectPrimitive.Trigger {...control}>
            <span className="truncate">
              <SelectPrimitive.Value>{caption}</SelectPrimitive.Value>
            </span>
            <SelectPrimitive.Icon asChild>{icon}</SelectPrimitive.Icon>
          </SelectPrimitive.Trigger>
          <SelectPrimitive.Portal>
            <SelectPrimitive.Content
              data-slot="select-content"
              position="popper"
              align="start"
              sideOffset={4}
              collisionPadding={8}
              aria-label={control['aria-label']}
              className={cn(
                surface,
                'max-h-[min(20rem,var(--radix-select-content-available-height))] w-[max(8rem,var(--radix-select-trigger-width))] max-w-(--radix-select-content-available-width)',
              )}
            >
              <SelectPrimitive.ScrollUpButton className={scroll}>
                <ChevronUp aria-hidden="true" className="size-4" />
              </SelectPrimitive.ScrollUpButton>
              <SelectPrimitive.Viewport className="overscroll-contain p-1">
                {options.map((option) => (
                  <SelectPrimitive.Item
                    data-slot="select-item"
                    key={option.value}
                    value={'v:' + option.value}
                    disabled={option.disabled}
                    textValue={option.label}
                    className="relative flex min-h-9 cursor-pointer items-center rounded-md py-2 pr-8 pl-2.5 wrap-anywhere outline-hidden select-none motion-safe:transition-colors motion-safe:duration-100 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[state=checked]:bg-active data-[state=checked]:font-medium data-[state=checked]:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-disabled:pointer-events-none data-disabled:opacity-50"
                  >
                    <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                    <SelectPrimitive.ItemIndicator className="absolute right-2.5">
                      <Check aria-hidden="true" className="size-4" />
                    </SelectPrimitive.ItemIndicator>
                  </SelectPrimitive.Item>
                ))}
              </SelectPrimitive.Viewport>
              <SelectPrimitive.ScrollDownButton className={scroll}>
                <ChevronDown aria-hidden="true" className="size-4" />
              </SelectPrimitive.ScrollDownButton>
            </SelectPrimitive.Content>
          </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
      )}
    </div>
  )
}
