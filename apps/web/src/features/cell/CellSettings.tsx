import { useMemo, useState, useSyncExternalStore } from 'react'
import { linkedFormat, linkedLabel, type Cell } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
import type { Session } from '@/lib/session'
import { Glyph } from '../Common'
import { SqlEngineField, type SqlEngine } from '../QueryDialog'
import { ChartFields } from './ChartFields'
import { RenameImpact } from './RenameImpact'
import { SettingsForm } from './SettingsForm'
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
  // Ne charger les sources complètes que pendant la configuration.
  const { doc, results } = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const [name, setName] = useState(cell.name)
  // Les références ajoutées dans l’éditeur restent visibles tant que la liste n’est pas modifiée.
  const [selection, setDeps] = useState<string[]>()
  const deps = selection ?? cell.dependsOn
  const [preferred, setEngine] = useState<SqlEngine>()
  const requiresDuckDB = doc.cells.some((c) => linkedFormat(c) && deps.includes(c.id))
  const engine = requiresDuckDB ? 'duckdb' : (preferred ?? cell.engine ?? 'sqlite')
  const [config, setConfig] = useState(() => readConfig(cell))
  const options = useMemo(() => eligibleSources(doc, cell), [doc, cell])
  const chart = cell.type === 'chart'
  const sql = cell.type === 'sql'
  const note = cell.type === 'markdown'
  return (
    <SettingsForm
      title={note ? 'Renommer la note' : chart ? 'Configurer le graphique' : 'Configurer la cellule'}
      description={
        note
          ? 'Le nom identifie la note sans modifier son texte.'
          : 'Le nom de sortie permet de retrouver ce résultat dans les cellules liées.'
      }
      close={onClose}
      apply={() => {
        if (chart && (!deps.length || !config.x || !config.y))
          throw new Error('Choisissez une source, un axe et une série numérique.')
        save({
          name: name.trim(),
          dependsOn: deps,
          ...(sql ? { engine } : {}),
          ...(chart ? { source: JSON.stringify(config) } : {}),
        })
      }}
    >
      <div className={sql || chart ? 'grid grid-cols-1 gap-3 @min-[545px]:grid-cols-2' : undefined}>
        <label className={ui.formField}>
          {note ? 'Nom de la note' : 'Nom de sortie'}
          <input
            autoFocus
            className="scroll-mt-32"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="off"
            maxLength={64}
            spellCheck={false}
          />
        </label>
        {sql && <SqlEngineField engine={engine} onChange={setEngine} requireDuckDB={requiresDuckDB} />}
        {chart && (
          <ChartFields
            config={config}
            setConfig={setConfig}
            options={options}
            source={doc.cells.find((c) => c.id === deps[0])}
            result={results[deps[0]]?.value}
            setSource={(id) => setDeps(id ? [id] : [])}
          />
        )}
      </div>
      <RenameImpact cell={cell} session={session} name={name} />
      {!chart && cell.type !== 'data' && !note && (
        <InputChoices cell={cell} options={options} deps={deps} setDeps={setDeps} />
      )}
    </SettingsForm>
  )
}

function inputHint(type: Cell['type'], options: Cell[]) {
  if (type === 'sql')
    return 'Les tableaux deviennent des tables SQL. Insérez un paramètre avec @ ou (SELECT value FROM nom).'
  if (type === 'python' && options.some((c) => linkedFormat(c)))
    return 'Avec Jupyter en mode reproductible, un fichier lié devient une relation DuckDB. Pour compter les lignes, utilisez ventes.count("*").fetchone()[0] en adaptant le nom.'
  if (type === 'rust')
    return 'Tapez @ pour ajouter une entrée sous la forme inputs["nom"]. Déclarez une fonction avec pub fn pour l’appeler depuis JavaScript ou TypeScript.'
  if (
    (type === 'javascript' || type === 'typescript') &&
    options.some((c) => c.type === 'rust' || c.type === 'python')
  )
    return 'Tapez @ dans l’éditeur pour choisir la valeur d’une cellule ou l’une de ses fonctions disponibles.'
  return 'Utilisez le nom de chaque entrée comme variable dans votre code.'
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
    <fieldset className="min-w-0">
      <legend className="font-medium text-sm">Entrées liées</legend>
      <p className="my-1.5 text-cell text-subtle">{inputHint(cell.type, options)}</p>
      <div className="grid max-h-40 grid-cols-1 gap-1 overflow-auto overscroll-contain @min-[545px]:grid-cols-2">
        {options.length ? (
          options.map((c) => (
            <label
              key={c.id}
              className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 font-mono text-cell wrap-anywhere transition-colors hover:bg-background has-checked:bg-active has-checked:text-primary focus-within:ring-2 focus-within:ring-ring focus-within:ring-inset"
            >
              <input
                type="checkbox"
                className="size-4 shrink-0"
                checked={deps.includes(c.id)}
                onChange={(e) =>
                  setDeps(e.target.checked ? [...deps, c.id] : deps.filter((d) => d !== c.id))
                }
              />
              <Glyph type={c.type} />
              {c.name}
              {linkedFormat(c) && <span className={ui.muted}>{linkedLabel(c)}</span>}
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
