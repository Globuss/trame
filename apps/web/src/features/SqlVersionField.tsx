import { useId, useMemo } from 'react'
import type { Revision } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
import { isQueryVersion } from '@/lib/sql-query'

const date = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

type Props = {
  history: readonly Revision[]
  revision?: number
  /** null permet de suivre le prochain calcul, undefined désactive ce choix. */
  latest?: number | null
  onChange: (revision?: number) => void
  label?: string
}

export function SqlVersionField({
  history,
  revision,
  latest,
  onChange,
  label = 'Version des données',
}: Props) {
  const hint = useId()
  const versions = useMemo(() => history.filter(isQueryVersion), [history])
  const options = useMemo(
    () =>
      versions.map((v) => (
        <option key={v.revision} value={v.revision}>
          Version {v.revision} du {date.format(new Date(v.at))}
        </option>
      )),
    [versions],
  )
  const fixed = revision !== undefined
  const missing = fixed && !versions.some((v) => v.revision === revision)
  return (
    <div>
      <label className={ui.formField}>
        {label}
        <select
          value={revision ?? ''}
          aria-describedby={fixed ? hint : undefined}
          onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
        >
          <option value="" disabled={latest === undefined}>
            Suivre la dernière version{latest ? ' (v' + latest + ')' : ''}
          </option>
          {missing && (
            <option value={revision} disabled>
              Version {revision} indisponible
            </option>
          )}
          {options}
        </select>
      </label>
      {fixed && (
        <p id={hint} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          {missing
            ? 'Choisissez une version disponible dans cet onglet.'
            : 'Cette version reste fixe tant que l’historique de cet onglet la conserve.'}
        </p>
      )}
    </div>
  )
}
