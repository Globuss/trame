import { useMemo, useState, useSyncExternalStore } from 'react'
import { linkedFormat, linkedLabel, type Cell } from '@trame/domain'
import * as ui from '@/components/ui/notebook'
import type { Session } from '@/lib/session'
import { isSqlPreview } from '@/lib/sql-query'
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
  const [asView, setAsView] = useState<boolean>()
  const view = asView ?? !!cell.view
  const requiresDuckDB = doc.cells.some((c) => isSqlPreview(c, results[c.id]) && deps.includes(c.id))
  const engine = requiresDuckDB ? 'duckdb' : (preferred ?? cell.engine ?? 'sqlite')
  const [config, setConfig] = useState(() => readConfig(cell))
  const options = useMemo(() => eligibleSources(doc, cell, results), [doc, cell, results])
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
        if (chart && (!options.some((c) => c.id === deps[0]) || !config.x || !config.y))
          throw new Error('Choisissez une source, un axe et une série numérique.')
        save({
          name: name.trim(),
          dependsOn: deps,
          ...(sql ? { engine, view: engine === 'duckdb' && view ? true : undefined } : {}),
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
            source={options.find((c) => c.id === deps[0])}
            result={requiresDuckDB ? undefined : results[deps[0]]?.value}
            setSource={(id) => setDeps(id ? [id] : [])}
          />
        )}
      </div>
      <RenameImpact cell={cell} session={session} name={name} />
      {sql && engine === 'duckdb' && (
        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-input bg-background px-3 py-2.5 transition-colors hover:border-ring has-checked:border-ring/50 has-checked:bg-active">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0"
            checked={view}
            onChange={(event) => setAsView(event.target.checked)}
          />
          <span>
            <span className="block font-medium text-heading">Utiliser comme vue</span>
            <span className="mt-0.5 block text-cell text-subtle">
              Afficher jusqu’à 50 lignes. DuckDB réexécute le SELECT pour chaque lecture en SQL ou en
              Python avec Podman.
            </span>
          </span>
        </label>
      )}
      {!chart && cell.type !== 'data' && cell.type !== 'quality' && !note && (
        <InputChoices cell={cell} options={options} deps={deps} setDeps={setDeps} />
      )}
    </SettingsForm>
  )
}

function inputHint(type: Cell['type'], options: Cell[]) {
  if (type === 'sql' && options.some((c) => c.view))
    return 'Après FROM, tapez @ et sélectionnez une vue pour interroger toutes ses lignes avec DuckDB.'
  if (type === 'sql')
    return 'Les tableaux deviennent des tables SQL. Insérez un paramètre avec @ ou (SELECT value FROM nom).'
  if (type === 'python') {
    const view = options.find((c) => c.view)
    const source = view ?? options.find((c) => linkedFormat(c))
    if (source)
      return (
        (view
          ? 'Liez une seule vue. Python reçoit son résultat complet dans un fichier temporaire, sans ses fichiers sources.'
          : 'Un fichier lié devient une relation DuckDB.') +
        ' Avec Podman en mode reproductible, comptez les lignes avec ' +
        source.name +
        '.count("*").fetchone()[0].'
      )
  }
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
              {c.view && (
                <span className={ui.muted}>
                  {cell.type === 'python' ? 'Vue DuckDB (Podman)' : 'Vue DuckDB'}
                </span>
              )}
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
