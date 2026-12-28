import type { Cell } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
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
  const rows = chartRows(source, result)
  const keys = Object.keys(rows?.[0] ?? {})
  const field = (k: 'x' | 'y' | 'compare', label: string) => (
    <label className={ui.formField}>
      {label}
      <select value={config[k]} onChange={(e) => setConfig({ ...config, [k]: e.target.value })}>
        <option value="">{k === 'compare' ? 'Aucune' : 'Sélectionnez une colonne…'}</option>
        {keys
          .filter((key) => k === 'x' || typeof rows?.[0]?.[key] === 'number')
          .map((key) => (
            <option key={key}>{key}</option>
          ))}
      </select>
    </label>
  )
  return (
    <>
      <label className={ui.formField}>
        Titre du graphique
        <input value={config.title} onChange={(e) => setConfig({ ...config, title: e.target.value })} />
      </label>
      <label className={ui.formField}>
        Source du graphique
        <select
          value={source?.id ?? ''}
          onChange={(e) => {
            setSource(e.target.value)
            setConfig({ ...config, x: '', y: '', compare: '' })
          }}
        >
          <option value="">Choisir un tableau…</option>
          {options.map((c) => (
            <option value={c.id} key={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {source && !rows?.length && (
        <p className={ui.muted}>Exécutez la source pour charger ses colonnes.</p>
      )}
      <div className="grid grid-cols-2 gap-3">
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
      </div>
      <label className={ui.formField}>
        Indicateur principal
        <select
          value={config.indicator ?? 'sum'}
          onChange={(e) =>
            setConfig({ ...config, indicator: e.target.value as typeof config.indicator })
          }
        >
          <option value="sum">Somme</option>
          <option value="average">Moyenne</option>
          <option value="last">Dernière valeur</option>
          <option value="none">Aucun</option>
        </select>
      </label>
      {config.indicator === 'last' && (
        <p className={ui.muted}>La dernière valeur correspond à la dernière ligne du tableau.</p>
      )}
    </>
  )
}
