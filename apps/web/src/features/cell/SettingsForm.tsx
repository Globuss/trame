import { useId, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { asError } from '@/lib/session'

type Props = {
  title: string
  description: string
  children: ReactNode
  apply: () => void
  close: () => void
}

export function SettingsForm({ title, description, children, apply, close }: Props) {
  const [error, setError] = useState('')
  const id = useId()
  return (
    <form
      data-inline-settings=""
      aria-labelledby={id}
      aria-describedby={id + '-help'}
      className="grid min-w-0 grid-cols-1 gap-3.5 border-b bg-muted px-5 py-4 text-ui text-foreground @max-[545px]:px-3 print:hidden"
      onKeyDown={(event) => {
        // Échap dans un sélecteur ouvert referme uniquement cette liste.
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          !event.currentTarget.contains(event.target as Node)
        )
          return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}
      onSubmit={(event) => {
        event.preventDefault()
        try {
          apply()
          close()
        } catch (reason) {
          setError(asError(reason))
        }
      }}
    >
      <header>
        <h3 id={id} className="font-semibold text-heading">
          {title}
        </h3>
        <p id={id + '-help'} className="mt-0.5 text-cell text-subtle">
          {description}
        </p>
      </header>
      {children}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={close}>
          Annuler
        </Button>
        <Button type="submit" size="sm">
          Appliquer
        </Button>
      </div>
    </form>
  )
}
