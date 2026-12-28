import { useId, useMemo } from 'react'
import type { Revision } from '@trame/domain'
import { Select } from '@/components/ui/select'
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
      versions.map((v) => ({
        value: String(v.revision),
        label: 'Version ' + v.revision + ' du ' + date.format(new Date(v.at)),
      })),
    [versions],
  )
  const fixed = revision !== undefined
  const missing = fixed && !versions.some((v) => v.revision === revision)
  return (
    <div>
      <Select
        label={label}
        value={String(revision ?? '')}
        aria-describedby={fixed ? hint : undefined}
        onValueChange={(value) => onChange(value === '' ? undefined : Number(value))}
        options={[
          {
            value: '',
            disabled: latest === undefined,
            label: 'Suivre la dernière version' + (latest ? ' (v' + latest + ')' : ''),
          },
          ...(missing
            ? [
                {
                  value: String(revision),
                  disabled: true,
                  label: 'Version ' + revision + ' indisponible',
                },
              ]
            : []),
          ...options,
        ]}
      />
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
