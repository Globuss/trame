import { useState, useSyncExternalStore } from 'react'
import type { Cell } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
import { Button } from '@/components/ui/button'
import {
  ConditionalDialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { asError, type Session } from '@/lib/session'
import { Glyph } from '../Common'
import { SqlEngineField, type SqlEngine } from '../QueryDialog'
import { ChartFields } from './ChartFields'
import type { SettingsPatch } from './commands'
import { eligibleSources, readConfig } from './settings'

export function CellSettings({
  cell,
  session,
  save,
  onClose,
}: {
  cell: Cell
  session: Session
  save: (patch: SettingsPatch) => void
  onClose: () => void
}) {
  // Les sources complètes ne servent que dans le dialogue ouvert.
  const { doc, results } = useSyncExternalStore(session.subscribe, session.snapshot)
  const [name, setName] = useState(cell.name)
  const [deps, setDeps] = useState(cell.dependsOn)
  const [preferred, setEngine] = useState<SqlEngine>(cell.engine ?? 'sqlite')
  const requiresDuckDB = doc.cells.some((c) => c.parquet && deps.includes(c.id))
  const engine = requiresDuckDB ? 'duckdb' : preferred
  const [config, setConfig] = useState(() => readConfig(cell))
  const [error, setError] = useState('')
  const options = eligibleSources(doc, cell)
  const chart = cell.type === 'chart'
  return (
    <ConditionalDialog onClose={onClose}>
      <DialogContent className={ui.modal}>
        <DialogTitle>Configurer la cellule</DialogTitle>
        <DialogDescription>
          Le nom permet de retrouver le résultat dans les cellules liées.
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (chart && (!deps.length || !config.x || !config.y)) {
              setError('Choisissez une source, un axe et une série numérique.')
              return
            }
            try {
              save({
                name: name.trim(),
                dependsOn: deps,
                ...(cell.type === 'sql' ? { engine } : {}),
                ...(chart ? { source: JSON.stringify(config) } : {}),
              })
              onClose()
            } catch (err) {
              setError(asError(err))
            }
          }}
        >
          <label className={ui.formField}>
            Nom de sortie
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              maxLength={64}
              spellCheck={false}
            />
          </label>
          {cell.type === 'sql' && (
            <SqlEngineField engine={engine} onChange={setEngine} requireDuckDB={requiresDuckDB} />
          )}
          {chart ? (
            <ChartFields
              config={config}
              setConfig={setConfig}
              options={options}
              source={doc.cells.find((c) => c.id === deps[0])}
              result={results[deps[0]]?.value}
              setSource={(id) => setDeps(id ? [id] : [])}
            />
          ) : (
            cell.type !== 'data' &&
            cell.type !== 'markdown' && (
              <InputChoices cell={cell} options={options} deps={deps} setDeps={setDeps} />
            )
          )}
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
      </DialogContent>
    </ConditionalDialog>
  )
}

function InputChoices({
  cell,
  options,
  deps,
  setDeps,
}: {
  cell: Cell
  options: Cell[]
  deps: string[]
  setDeps: (deps: string[]) => void
}) {
  return (
    <fieldset>
      <legend className="font-medium text-sm">Entrées liées</legend>
      <p className={ui.muted + ' ' + 'my-2'}>
        {cell.type === 'sql'
          ? 'Les tableaux deviennent des tables SQL. Insérez un paramètre avec @ ou (SELECT value FROM nom).'
          : cell.type === 'rust'
            ? 'Tapez @ dans l’éditeur pour insérer une entrée sous la forme inputs["nom"].'
            : 'Utilisez le nom de chaque entrée comme variable dans votre code.'}
      </p>
      <div className="max-h-48 overflow-auto">
        {options.length ? (
          options.map((c) => (
            <label
              key={c.id}
              className="flex cursor-pointer items-center gap-2 py-1.5 font-mono text-ui wrap-anywhere"
            >
              <input
                type="checkbox"
                checked={deps.includes(c.id)}
                onChange={(e) =>
                  setDeps(e.target.checked ? [...deps, c.id] : deps.filter((d) => d !== c.id))
                }
              />
              <Glyph type={c.type} />
              {c.name}
              {c.parquet && <span className={ui.muted}>Parquet</span>}
              {cell.bindings?.some((b) => b.cellId === c.id) && (
                <span className={ui.muted}>
                  {cell.bindings
                    .filter((b) => b.cellId === c.id)
                    .map((b) => b.alias + '()')
                    .join(', ')}
                </span>
              )}
            </label>
          ))
        ) : (
          <p className={ui.muted}>
            Aucune source disponible. Ajoutez une cellule de données ou de code.
          </p>
        )}
      </div>
    </fieldset>
  )
}
