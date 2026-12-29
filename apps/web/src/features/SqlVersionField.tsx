import { useId, useMemo } from 'react'
import type { LakeSnapshot } from '@trame/execution-contract'
import { snapshotLabel } from '@/lake/snapshotLabels'
import type { Revision } from '@trame/domain'
import { Select } from '@/components/ui/select'
import { isQueryVersion, sqlVersionDate } from '@/lib/sql-query'

type Props = {
  history: readonly Revision[]
  snapshots?: readonly number[]
  metadata?: readonly LakeSnapshot[]
  revision?: number
  /** null permet de suivre le prochain calcul, undefined désactive ce choix. */
  latest?: number | null
  onChange: (revision?: number) => void
  label?: string
}

export function versionChoice({ revision, at, mutation, view }: Revision) {
  const operation = view ? ' (aperçu)' : mutation ? ' (' + mutation.operation + ')' : ''
  return {
    value: String(revision),
    label: 'Version ' + revision + operation + ' du ' + sqlVersionDate.format(new Date(at)),
  }
}

export function SqlVersionField({
  history,
  snapshots,
  metadata,
  revision,
  latest,
  onChange,
  label = 'Version des données',
}: Props) {
  const hint = useId()
  const versions = useMemo(() => history.filter(isQueryVersion), [history])
  const options = useMemo(
    () =>
      snapshots
        ? snapshots.map((version) => ({
            value: String(version),
            label: snapshotLabel(version, metadata),
          }))
        : versions.map(versionChoice),
    [versions, snapshots, metadata],
  )
  const fixed = revision !== undefined
  const missing = fixed && !options.some((v) => v.value === String(revision))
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
          {snapshots
            ? missing
              ? 'Ouvrez l’historique de la table pour vérifier ses versions.'
              : 'Cette version restera fixe après réouverture du carnet local.'
            : missing
              ? 'Choisissez une version disponible dans cet onglet.'
              : 'Cette version reste fixe tant que l’historique de cet onglet la conserve.'}
        </p>
      )}
    </div>
  )
}
