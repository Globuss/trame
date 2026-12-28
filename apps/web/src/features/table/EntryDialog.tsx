import { useState } from 'react'
import { Button } from '@/components/ui/button'
import * as ui from '@/components/ui/notebook'
import {
  ConditionalDialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'

export type Edit = { row: number; column: string; initial: string | number }
export function EntryDialog({
  edit,
  close,
  apply,
}: {
  edit: Edit
  close: () => void
  apply: (v: number | string) => void
}) {
  const [text, setText] = useState(String(edit.initial))
  const numeric = typeof edit.initial === 'number'
  const parsed = numeric ? Number(text.replace(',', '.')) : text
  const invalid = numeric && (!text.trim() || !Number.isFinite(parsed))
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent className={ui.modal}>
        <DialogTitle>Modifier une valeur</DialogTitle>
        <DialogDescription>
          Ligne {edit.row + 1} du tableau d’origine. Les calculs liés seront à relancer.
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!invalid) {
              apply(parsed)
              close()
            }
          }}
        >
          <label className={ui.formField}>
            {edit.column}
            {numeric ? (
              <input
                autoFocus
                autoComplete="off"
                name="value"
                inputMode="decimal"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            ) : (
              <textarea
                autoFocus
                autoComplete="off"
                name="value"
                rows={3}
                className="mt-2 block w-full rounded-md border p-2"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </label>
          {invalid && (
            <p role="alert" className="text-sm text-destructive">
              Saisissez un nombre.
            </p>
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Annuler
              </Button>
            </DialogClose>
            <Button disabled={invalid || edit.initial === parsed}>Enregistrer</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </ConditionalDialog>
  )
}
