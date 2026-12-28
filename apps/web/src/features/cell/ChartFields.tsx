import { useMemo } from 'react'
import type { Cell } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
import { Select } from '@/components/ui/select'
import { chartRows, type ChartConfig } from './settings'

type Props = {
  source?: Cell
  result: unknown
  options: Cell[]
  config: ChartConfig
  setConfig: (config: ChartConfig) => void
  setSource: (id: string) => void
}

export function ChartFields({ source, result, options, config, setConfig, setSource }: Props) {
  const rows = useMemo(() => chartRows(source, result), [source, result])
  const keys = Object.keys(rows?.[0] ?? {})
  const field = (k: 'x' | 'y' | 'compare', label: string) => (
    <Select
      label={label}
      value={config[k]}
      onValueChange={(value) => setConfig({ ...config, [k]: value })}
      options={[
        { value: '', label: k === 'compare' ? 'Aucune' : 'Sélectionnez une colonne…' },
        ...keys
          .filter((key) => key && (k === 'x' || typeof rows?.[0]?.[key] === 'number'))
          .map((key) => ({ value: key, label: key })),
      ]}
    />
  )
  return (
    <>
      <label className={ui.formField}>
        Titre du graphique
        <input value={config.title} onChange={(e) => setConfig({ ...config, title: e.target.value })} />
      </label>
      <Select
        label="Source du graphique"
        value={source?.id ?? ''}
        onValueChange={(id) => {
          setSource(id)
          setConfig({ ...config, x: '', y: '', compare: '' })
        }}
        options={[
          { value: '', label: 'Choisir un tableau…' },
          ...options.map((c) => ({ value: c.id, label: c.name })),
        ]}
      />
      <Select
        label="Indicateur principal"
        value={config.indicator ?? 'sum'}
        onValueChange={(value) => setConfig({ ...config, indicator: value as typeof config.indicator })}
        options={[
          { value: 'sum', label: 'Somme' },
          { value: 'average', label: 'Moyenne' },
          { value: 'last', label: 'Dernière valeur' },
          { value: 'none', label: 'Aucun' },
        ]}
      />
      {config.indicator === 'last' && (
        <p className="col-span-full text-cell text-subtle">
          La dernière valeur correspond à la dernière ligne du tableau.
        </p>
      )}
      {source && !rows?.length && (
        <p className="col-span-full text-cell text-subtle">
          Exécutez la source pour charger ses colonnes.
        </p>
      )}
      {field('x', 'Axe horizontal')}
      {field('y', 'Série principale')}
      {field('compare', 'Comparaison')}
      <label className={ui.formField}>
        Unité
        <input
          value={config.unit}
          maxLength={12}
          onChange={(e) => setConfig({ ...config, unit: e.target.value })}
        />
      </label>
    </>
  )
}
