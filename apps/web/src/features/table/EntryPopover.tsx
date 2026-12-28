import { useId, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { parseEntry, type Entry } from './presentation'

type Props<T extends Entry = Entry> = {
  edit: T
  close: () => void
  apply: (value: Entry['initial']) => void
}

// Un seul éditeur pour toutes les cellules, y compris les tableaux très larges.
export function EntryPopover({ edit, close, apply }: Props<Entry & { trigger: HTMLButtonElement }>) {
  const [open, setOpen] = useState(true)
  const anchor = useRef(edit.trigger)
  const outside = useRef(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor virtualRef={anchor} />
      <Popover.Portal>
        <Popover.Content
          aria-label={'Modifier ' + edit.column + ', ligne ' + (edit.row + 1)}
          align="start"
          sideOffset={7}
          collisionPadding={12}
          className="z-50 max-h-(--radix-popover-content-available-height) w-84 max-w-(--radix-popover-content-available-width) overflow-y-auto overscroll-contain rounded-lg border bg-popover p-3.5 text-ui text-popover-foreground shadow-flyout motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out fade-in-0 fade-out-0 data-[state=open]:animation-duration-160 data-[state=open]:ease-paper data-[state=closed]:animation-duration-110 data-[state=closed]:ease-in data-[state=closed]:pointer-events-none! data-[side=bottom]:slide-in-from-top-1 data-[side=top]:slide-in-from-bottom-1"
          onInteractOutside={() => {
            outside.current = true
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!outside.current && document.activeElement === document.body && edit.trigger.isConnected)
              edit.trigger.focus({ preventScroll: true })
            close()
          }}
        >
          <EntryForm edit={edit} close={() => setOpen(false)} apply={apply} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function EntryForm({ edit, close, apply }: Props) {
  const id = useId()
  const numeric = typeof edit.initial === 'number'
  const [text, setText] = useState(() =>
    numeric ? String(edit.initial).replace('.', ',') : String(edit.initial),
  )
  const value = parseEntry(edit.initial, text)
  const invalid = value === undefined
  const field = {
    id,
    autoComplete: 'off',
    name: 'value',
    'aria-invalid': invalid,
    'aria-describedby': id + '-hint',
    className:
      'block min-w-0 w-full rounded-md border border-input bg-background px-2.5 py-2 text-secondary-foreground aria-invalid:border-destructive aria-invalid:outline-destructive',
    value: text,
  }
  return (
    <form
      className="grid min-w-0 gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (invalid) return
        if (value !== edit.initial) apply(value)
        close()
      }}
    >
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">Ligne {edit.row + 1} du tableau d’origine</p>
        <label htmlFor={id} className="font-semibold wrap-anywhere text-heading">
          {edit.column}
        </label>
      </div>
      {numeric ? (
        <input {...field} inputMode="decimal" onChange={(event) => setText(event.target.value)} />
      ) : (
        <textarea
          {...field}
          rows={3}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }}
        />
      )}
      <div id={id + '-hint'} className="text-xs text-muted-foreground">
        {invalid ? (
          <p role="alert" className="text-destructive">
            Saisissez un nombre.
          </p>
        ) : (
          <p>Les calculs liés seront à relancer.</p>
        )}
        {!numeric && <p>Maj + Entrée pour aller à la ligne.</p>}
      </div>
      <div className="mt-1 flex flex-wrap justify-end gap-2 [&_kbd]:font-sans max-[360px]:[&_kbd]:hidden pointer-coarse:[&_kbd]:hidden">
        <Button type="button" size="sm" variant="ghost" onClick={close} aria-keyshortcuts="Escape">
          Annuler
          <kbd aria-hidden="true">Échap</kbd>
        </Button>
        <Button
          type="submit"
          size="sm"
          disabled={invalid || value === edit.initial}
          aria-keyshortcuts="Enter"
        >
          Enregistrer
          <kbd aria-hidden="true" className="bg-primary-foreground/15 text-primary-foreground">
            Entrée
          </kbd>
        </Button>
      </div>
    </form>
  )
}
