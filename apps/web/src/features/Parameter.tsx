import * as ui from '@/components/ui/notebook'
import { useState, useEffect } from 'react'
import {
  defaultParameter,
  parameterKinds,
  parseParameter,
  type Parameter,
  type Cell,
} from '@trame/domain'
import { toast } from 'sonner'
import { asError, type Session } from '@/lib/session'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { Modal } from './Panels'

function Control({
  config,
  disabled,
  change,
}: {
  config: Parameter
  disabled?: boolean
  change: (v: Parameter['value']) => void
}) {
  const { kind, value, label } = config
  const [buffer, setBuffer] = useState(String(value))
  useEffect(() => setBuffer(String(value)), [value])
  const base = { disabled, 'aria-label': label, autoComplete: 'off' }
  if (kind === 'checkbox')
    return (
      <input {...base} type="checkbox" checked={!!value} onChange={(e) => change(e.target.checked)} />
    )
  if (kind === 'select')
    return (
      <select {...base} value={String(value)} onChange={(e) => change(e.target.value)}>
        {config.options?.map((opt) => (
          <option key={opt}>{opt}</option>
        ))}
      </select>
    )
  if (kind === 'range')
    return (
      <div className="flex w-[min(60%,26rem)] items-center gap-3 @max-[545px]:basis-full [&_input[type=range]]:w-full [&_input[type=range]]:cursor-pointer [&_input[type=number]]:w-20 [&_input[type=number]]:shrink-0 [&_input[type=number]]:text-center">
        <input
          {...base}
          type="range"
          min={config.min}
          max={config.max}
          step={config.step}
          value={String(value)}
          onChange={(e) => change(e.target.valueAsNumber)}
        />
        <input
          {...base}
          aria-label={'Valeur du paramètre « ' + label + ' »'}
          type="number"
          value={buffer}
          min={config.min}
          max={config.max}
          step={config.step}
          onChange={(e) => {
            setBuffer(e.target.value)
            if (e.target.value && e.target.validity.valid) change(e.target.valueAsNumber)
          }}
          onBlur={() => setBuffer(String(value))}
        />
      </div>
    )
  if (kind === 'text')
    return (
      <input
        {...base}
        type="text"
        maxLength={4000}
        value={String(value)}
        onChange={(e) => change(e.target.value)}
      />
    )
  return (
    <input
      {...base}
      type={kind}
      value={buffer}
      step="any"
      onChange={(e) => {
        setBuffer(e.target.value)
        if (e.target.value && e.target.validity.valid)
          change(kind === 'number' ? e.target.valueAsNumber : e.target.value)
      }}
      onBlur={() => setBuffer(String(value))}
    />
  )
}
export function ParameterField({
  cell,
  session,
  disabled = false,
}: {
  cell: Cell
  session: Session
  disabled?: boolean
}) {
  const config = parseParameter(cell.source)
  const update = (value: Parameter['value']) => {
    try {
      session.dispatch({
        type: 'update',
        id: cell.id,
        patch: { source: JSON.stringify({ ...config, value }) },
      })
      void session.run(cell.id).catch((e) => toast.error(asError(e)))
    } catch (error) {
      toast.error(asError(error))
    }
  }
  return (
    <div className={ui.paramRow}>
      <span>{config.label}</span>
      <Control config={config} disabled={disabled} change={update} />
    </div>
  )
}
export function ParameterSettings({
  cell,
  session,
  close,
}: {
  cell: Cell
  session: Session
  close: () => void
}) {
  const [config, update] = useState(() => parseParameter(cell.source))
  const [name, rename] = useState(cell.name)
  const [choices, write] = useState(config.options?.join('\n') ?? 'A\nB')
  const [error, setError] = useState('')
  const options = choices
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  const draft =
    config.kind === 'select'
      ? {
          ...config,
          options,
          value: options.includes(String(config.value)) ? config.value : (options[0] ?? ''),
        }
      : config
  return (
    <Modal
      title="Configurer le paramètre"
      body="Utilisez son nom dans une cellule liée ou dans une note avec @."
      close={close}
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          try {
            const source = JSON.stringify(draft)
            parseParameter(source)
            session.dispatch({ type: 'update', id: cell.id, patch: { source, name: name.trim() } })
            void session.run(cell.id).catch((e) => toast.error(asError(e)))
            close()
          } catch (e) {
            setError(asError(e))
          }
        }}
      >
        <label className={ui.formField}>
          Libellé
          <input
            required
            maxLength={120}
            value={config.label}
            onChange={(e) => update({ ...config, label: e.target.value })}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className={ui.formField}>
            Nom de sortie
            <input required value={name} onChange={(e) => rename(e.target.value)} />
          </label>
          <label className={ui.formField}>
            Type
            <select
              value={config.kind}
              onChange={(e) =>
                update(defaultParameter(e.target.value as Parameter['kind'], config.label))
              }
            >
              {Object.entries(parameterKinds).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        </div>
        {config.kind === 'range' && (
          <div className="grid grid-cols-3 gap-3">
            {(['min', 'max', 'step'] as const).map((field, i) => (
              <label key={field} className={ui.formField}>
                {['Minimum', 'Maximum', 'Pas'][i]}
                <input
                  required
                  type="number"
                  step="any"
                  defaultValue={config[field]}
                  onChange={(e) => update({ ...config, [field]: e.target.valueAsNumber })}
                />
              </label>
            ))}
          </div>
        )}
        {config.kind === 'select' && (
          <label className={ui.formField}>
            Choix, un par ligne
            <textarea
              className="w-full border rounded-md p-2 mt-2"
              value={choices}
              onChange={(e) => write(e.target.value)}
              rows={4}
            />
          </label>
        )}
        <div className={ui.paramRow + ' p-0!'}>
          Valeur
          <Control key={draft.kind} config={draft} change={(value) => update({ ...draft, value })} />
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline">
              Annuler
            </Button>
          </DialogClose>
          <Button>Appliquer</Button>
        </DialogFooter>
      </form>
    </Modal>
  )
}
