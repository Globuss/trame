import { useState, Suspense, lazy, type ReactNode } from 'react'
import { Note, OutputView } from './OutputView'
import { ParameterField, ParameterSettings } from './Parameter'
import { SqlEngineField, sqlEngines, type SqlEngine } from './QueryDialog'
import {
  ArrowUp,
  ArrowRightLeft,
  ArrowDown,
  Braces,
  ChartColumn,
  ChartSpline,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  GitFork,
  FunctionSquare,
  MessageSquareText,
  LoaderCircle,
  Pencil,
  Play,
  Settings2,
  Square,
  Trash2,
  Upload,
  Eye,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { type Cell, type Notebook, type CellType, type Command, affectedCells } from '@trame/domain'
import { types } from '@/lib/templates'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { asTable } from '@/lib/tabular'
import { type Session, asError, chartConfig } from '@/lib/session'
import { Glyph, IconButton } from './Common'

const Editor = lazy(() => import('./Editor'))
type DocState = ReturnType<Session['snapshot']>
type Props = {
  cell: Cell
  index: number
  state: DocState
  session: Session
  appMode: boolean
  convert: (type: CellType, source: string) => void
  onNext: () => void
  upload: (csv?: string) => void
  reading: boolean
  autoFocus: boolean
  run: () => void
  trace: () => void
  assist: () => void
  duplicate: () => void
  remove: () => void
  replace: () => void
  onChart: () => void
  onSql: () => void
  explore: (id: string) => void
  useFunction: (name: string) => void
}
const fallbackConfig = {
  title: 'Mon graphique',
  x: '',
  y: '',
  compare: '',
  kind: 'line' as const,
  unit: '',
}
function readConfig(c: Cell) {
  try {
    return chartConfig(c)
  } catch {
    return fallbackConfig
  }
}
function CellSettings({
  cell,
  doc,
  results,
  save,
  onClose,
}: {
  cell: Cell
  doc: Notebook
  results: DocState['results']
  save: (patch: Partial<Pick<Cell, 'source' | 'name' | 'dependsOn' | 'engine'>>) => void
  onClose: () => void
}) {
  const [name, setName] = useState(cell.name)
  const [deps, setDeps] = useState(cell.dependsOn)
  const [preferred, setEngine] = useState<SqlEngine>(cell.engine ?? 'sqlite')
  const requiresDuckDB = doc.cells.some((c) => c.parquet && deps.includes(c.id))
  const engine = requiresDuckDB ? 'duckdb' : preferred
  const [config, setConfig] = useState<ReturnType<typeof chartConfig>>(() => readConfig(cell))
  const [error, setError] = useState('')
  const desc = new Set(affectedCells(doc, cell.id))
  const options = doc.cells.filter(
    (c) => c.type !== 'markdown' && !desc.has(c.id) && (!c.parquet || cell.type === 'sql'),
  )
  const source = doc.cells.find((c) => c.id === deps[0])
  let rows = asTable(results[deps[0]]?.value)
  if (source?.type === 'data') {
    try {
      rows = asTable(JSON.parse(source.source))
    } catch {
      rows = null
    }
  }
  const keys = Object.keys(rows?.[0] ?? {})
  const chart = cell.type === 'chart'
  const field = (k: 'x' | 'y' | 'compare', label: string) => (
    <label className="form-field">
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
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
    >
      <DialogContent className="modal">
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
          <label className="form-field">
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
            <>
              <label className="form-field">
                Titre du graphique
                <input
                  value={config.title}
                  onChange={(e) => setConfig({ ...config, title: e.target.value })}
                />
              </label>
              <label className="form-field">
                Source du graphique
                <select
                  value={deps[0] ?? ''}
                  onChange={(e) => {
                    setDeps(e.target.value ? [e.target.value] : [])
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
                <p className="muted">Exécutez la source pour charger ses colonnes.</p>
              )}
              <div className="grid grid-cols-2 gap-3">
                {field('x', 'Axe horizontal')}
                {field('y', 'Série principale')}
                {field('compare', 'Comparaison')}
                <label className="form-field">
                  Unité
                  <input
                    value={config.unit}
                    maxLength={12}
                    onChange={(e) => setConfig({ ...config, unit: e.target.value })}
                  />
                </label>
              </div>
            </>
          ) : (
            cell.type !== 'data' &&
            cell.type !== 'markdown' && (
              <fieldset>
                <legend className="font-medium text-sm">Entrées liées</legend>
                <p className="muted my-2">
                  {cell.type === 'sql'
                    ? 'Les tableaux deviennent des tables SQL. Insérez un paramètre avec @ ou (SELECT value FROM nom).'
                    : 'Utilisez le nom de chaque entrée comme variable dans votre code.'}
                </p>
                <div className="max-h-48 overflow-auto">
                  {options.length ? (
                    options.map((c) => (
                      <label key={c.id} className="checkrow">
                        <input
                          type="checkbox"
                          checked={deps.includes(c.id)}
                          onChange={(e) =>
                            setDeps(e.target.checked ? [...deps, c.id] : deps.filter((d) => d !== c.id))
                          }
                        />
                        <Glyph type={c.type} />
                        {c.name}
                        {c.parquet && <span className="muted"> · Parquet</span>}
                        {cell.bindings?.some((b) => b.cellId === c.id) && (
                          <span className="muted">
                            {' '}
                            ·{' '}
                            {cell.bindings
                              .filter((b) => b.cellId === c.id)
                              .map((b) => b.alias + '()')
                              .join(', ')}
                          </span>
                        )}
                      </label>
                    ))
                  ) : (
                    <p className="muted">
                      Aucune source disponible. Ajoutez une cellule de données ou de code.
                    </p>
                  )}
                </div>
              </fieldset>
            )
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Annuler
            </Button>
            <Button>Appliquer</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
export function CellView({
  cell,
  index,
  state,
  session,
  reading,
  appMode,
  convert,
  onNext,
  upload,
  autoFocus,
  run,
  trace,
  assist,
  duplicate,
  remove,
  replace,
  onChart,
  onSql,
  explore,
  useFunction,
}: Props) {
  const { doc, results, running } = state
  const out = results[cell.id]
  const [settings, showSettings] = useState(false)
  const [collapsed, collapse] = useState(false)
  const [editing, edit] = useState(cell.type === 'markdown' && !cell.source)
  const isMd = cell.type === 'markdown',
    isData = cell.type === 'data',
    isChart = cell.type === 'chart'
  const isParam = cell.type === 'parameter'
  const hasData = !!cell.source.trim() || session.hasFile(cell.id)
  const executing = running === cell.id
  const preview = () => session.previewChart(cell.id).catch((e) => toast.error(asError(e)))
  function send(command: Command) {
    try {
      session.dispatch(command)
    } catch (e) {
      toast.error(asError(e))
    }
  }
  const update = (source: string) => {
    if (source !== cell.source) send({ type: 'update', id: cell.id, patch: { source } })
  }
  function updateTable(source: string) {
    try {
      session.dispatch({ type: 'update', id: cell.id, patch: { source } })
      void session.run(cell.id).catch((e) => toast.error(asError(e)))
    } catch (error) {
      toast.error(asError(error))
    }
  }
  const move = (n: number) => send({ type: 'move', id: cell.id, index: index + n })
  const tools = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" aria-label={'Options de ' + cell.name} className="tool">
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem onSelect={() => showSettings(true)}>
          <Settings2 />
          Configurer
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ArrowRightLeft />
            Convertir en…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {(Object.keys(types) as CellType[])
              .filter((t) => t !== cell.type)
              .map((t) => (
                <DropdownMenuItem key={t} onSelect={() => convert(t, cell.source)}>
                  <Glyph type={t} />
                  {types[t]}
                </DropdownMenuItem>
              ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {!isMd && (
          <DropdownMenuItem onSelect={trace}>
            <GitFork />
            Voir les dépendances
          </DropdownMenuItem>
        )}
        {!isParam && !isData && !isChart && (
          <DropdownMenuItem onSelect={assist}>
            <MessageSquareText />
            Demander à l’assistant
          </DropdownMenuItem>
        )}
        {isData && (
          <DropdownMenuItem onSelect={replace}>
            <Upload />
            Remplacer les données
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={duplicate}>
          <Copy />
          Dupliquer
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === 0} onSelect={() => move(-1)}>
          <ArrowUp />
          Monter
        </DropdownMenuItem>
        <DropdownMenuItem disabled={index === doc.cells.length - 1} onSelect={() => move(1)}>
          <ArrowDown />
          Descendre
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive" onSelect={remove}>
          <Trash2 />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  const inputs = cell.dependsOn
    .filter((id) => !cell.bindings?.some((fn) => fn.cellId === id))
    .map((id) => doc.cells.find((c) => c.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  const editor = (
    <Suspense
      fallback={
        <pre className="p-3 text-xs overflow-auto">{cell.source || 'Chargement de l’éditeur…'}</pre>
      }
    >
      <Editor
        cell={cell}
        doc={doc}
        outputs={results}
        autoDetect={isMd && autoFocus}
        onCommand={(what, csv) => (what === 'ai' ? assist() : upload(csv))}
        onConvert={convert}
        onReference={(id, name, alias) => {
          const current = session.snapshot().doc.cells.find((c) => c.id === cell.id)!
          const dependsOn = current.dependsOn.includes(id)
            ? current.dependsOn
            : [...current.dependsOn, id]
          if (name && !current.bindings?.some((b) => b.cellId === id && b.name === name)) {
            const bindings = [...(current.bindings ?? []), { cellId: id, name, alias: alias ?? name }]
            send({ type: 'update', id: cell.id, patch: { dependsOn, bindings } })
          } else if (dependsOn !== current.dependsOn) {
            const parquet = doc.cells.find((c) => c.id === id)?.parquet
            send({
              type: 'update',
              id: cell.id,
              patch: { dependsOn, ...(parquet && { engine: 'duckdb' }) },
            })
          }
        }}
        onNext={() => {
          if (isMd) edit(false)
          onNext()
        }}
        onChange={update}
        onRun={isMd ? () => edit(false) : run}
        autoFocus={autoFocus || editing}
      />
    </Suspense>
  )
  const wrapSettings: ReactNode =
    settings && isParam ? (
      <ParameterSettings cell={cell} session={session} close={() => showSettings(false)} />
    ) : (
      settings && (
        <CellSettings
          cell={cell}
          doc={doc}
          results={results}
          save={(patch) => {
            session.dispatch({ type: 'update', id: cell.id, patch })
            if (isChart) void preview()
          }}
          onClose={() => showSettings(false)}
        />
      )
    )
  if (isMd && (!editing || reading)) {
    return (
      <article
        className="md-block"
        aria-label={'Note ' + cell.name}
        onDoubleClick={(e) => {
          if (!reading && !(e.target as Element).closest('a,button')) edit(true)
        }}
      >
        <Note source={cell.source} doc={doc} results={results} />
        {!reading && (
          <div className="note-actions">
            <IconButton label="Modifier le Markdown" onClick={() => edit(true)}>
              <Pencil />
            </IconButton>
            {tools}
          </div>
        )}
        {wrapSettings}
      </article>
    )
  }
  const visible = reading || !collapsed
  const ready = out && !out.error && !out.stale
  const kind = isChart ? readConfig(cell) : fallbackConfig
  return (
    <article
      className={'cell ' + (isChart ? 'chart-cell ' : '') + (executing ? 'running' : '')}
      aria-label={types[cell.type] + ' · ' + cell.name}
    >
      {!reading && (
        <div className="cell-top">
          {!isMd && !isParam && (
            <IconButton
              className="play-cell"
              disabled={!!running && !executing}
              label={executing ? 'Arrêter' : 'Exécuter ' + cell.name + ' (Maj + Entrée)'}
              onClick={executing ? () => session.stop() : run}
            >
              {executing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
            </IconButton>
          )}
          <button
            className="type-label"
            onClick={() => showSettings(true)}
            aria-label={'Configurer ' + cell.name}
            aria-description={
              cell.type === 'sql' ? 'Moteur SQL · ' + sqlEngines[cell.engine ?? 'sqlite'] : undefined
            }
            aria-haspopup="dialog"
          >
            <Glyph type={cell.type} />
            {isMd && autoFocus ? 'Texte' : cell.parquet ? 'Parquet' : types[cell.type]}
            {cell.type === 'sql' && (
              <span className="cell-sql-engine">{sqlEngines[cell.engine ?? 'sqlite']}</span>
            )}
            <span className="cell-name">{cell.name}</span>
            <Settings2 className="settings-hint" size={14} />
          </button>
          <div className="cell-right">
            {!isMd && out?.revision && (
              <button
                className="revision-link"
                aria-label={'Voir les versions de ' + cell.name + ' · v' + out.revision}
                title="Historique du résultat"
                onClick={() => explore(cell.id)}
              >
                v{out.revision}
              </button>
            )}
            {executing ? (
              <LoaderCircle className="animate-spin size-4 text-primary" />
            ) : out?.stale ? (
              <span className="stale">À relancer</span>
            ) : (
              ready &&
              !isParam &&
              !isData &&
              !isChart && (
                <span className="run-time">
                  <Check size={14} />
                  {out.ms > 0 ? out.ms + ' ms' : '< 1 ms'}
                </span>
              )
            )}
            {isChart && (
              <div className="chart-switch" role="group" aria-label="Type de graphique">
                {(['line', 'bar'] as const).map((k) => (
                  <IconButton
                    key={k}
                    label={k === 'line' ? 'Courbe' : 'Barres'}
                    pressed={kind.kind === k}
                    onClick={() => {
                      if (k !== kind.kind) update(JSON.stringify({ ...kind, kind: k }))
                      void preview()
                    }}
                  >
                    {k === 'line' ? <ChartSpline /> : <ChartColumn />}
                  </IconButton>
                ))}
              </div>
            )}
            {isData && (
              <>
                <IconButton label="Remplacer les données" onClick={replace}>
                  <Upload />
                </IconButton>
                {!cell.parquet && (
                  <IconButton
                    label={editing ? 'Aperçu' : 'Modifier les données JSON'}
                    onClick={() => {
                      if (editing) run()
                      edit(!editing)
                    }}
                  >
                    {editing ? <Eye /> : <Braces />}
                  </IconButton>
                )}
              </>
            )}
            {isChart && (
              <IconButton
                label={inputs ? 'Voir la provenance · ' + inputs : 'Voir la provenance'}
                onClick={trace}
              >
                <GitFork />
              </IconButton>
            )}
            {isMd ? (
              <Button variant="outline" size="sm" onClick={() => edit(false)}>
                <Check />
                Terminer
              </Button>
            ) : (
              <IconButton label={collapsed ? 'Déplier' : 'Replier'} onClick={() => collapse(!collapsed)}>
                {collapsed ? <ChevronRight /> : <ChevronDown />}
              </IconButton>
            )}
            {tools}
          </div>
        </div>
      )}
      {appMode && isData && (
        <div className="app-file">
          <span>
            <strong>{cell.name}</strong> ·{' '}
            {out?.error
              ? out.error
              : !hasData
                ? 'Fichier attendu'
                : cell.parquet
                  ? 'Parquet lié'
                  : out?.stale
                    ? 'Données modifiées'
                    : Array.isArray(out?.value)
                      ? out.value.length + ' lignes'
                      : 'Données chargées'}
          </span>
          <Button variant="outline" size="sm" onClick={replace}>
            <Upload />
            {hasData ? 'Changer le fichier' : 'Charger un fichier'}
          </Button>
        </div>
      )}
      {reading && !isMd && !isParam && !isChart && !(isData && appMode) && (
        <div className="read-caption">{cell.name.replace(/^a_/, 'à_').replaceAll('_', ' ')}</div>
      )}
      {appMode && isData ? null : visible && isParam ? (
        <ParameterField cell={cell} session={session} disabled={reading && !appMode} />
      ) : (
        visible && (
          <>
            {!reading &&
              cell.bindings?.map((binding) => {
                const origin = doc.cells.find((c) => c.id === binding.cellId)!
                const output = results[binding.cellId]
                const fn = output?.functions?.find((f) => f.name === binding.name)
                return (
                  <div key={binding.alias} className="fn-row">
                    <button
                      onClick={() => explore(origin.id)}
                      title={fn?.documentation || 'Voir la fonction'}
                    >
                      <FunctionSquare size={15} />
                      <code>
                        {binding.alias === binding.name
                          ? (fn?.signature ?? binding.name)
                          : binding.alias + ' ← ' + binding.name}
                      </code>
                      <span>
                        Python · {origin.name}
                        {output?.revision && ' · v' + output.revision}
                        {output?.stale ? ' · à relancer' : !fn && output ? ' · indisponible' : ''}
                      </span>
                    </button>
                    <IconButton
                      label={'Délier ' + binding.alias}
                      onClick={() => {
                        const bindings = cell.bindings!.filter((b) => b !== binding)
                        const dependsOn = bindings.some((b) => b.cellId === origin.id)
                          ? cell.dependsOn
                          : cell.dependsOn.filter((id) => id !== origin.id)
                        send({ type: 'update', id: cell.id, patch: { dependsOn, bindings } })
                      }}
                    >
                      <X />
                    </IconButton>
                  </div>
                )
              })}
            {!reading && !isChart && (!isData || editing) && <div className="editor">{editor}</div>}
            {out?.stale && reading ? (
              <p className="stale px-4 py-3">Résultat à actualiser</p>
            ) : isData && !hasData && !editing && !reading ? (
              <div className="empty-out">
                <Button variant="outline" size="sm" onClick={replace}>
                  <Upload />
                  {cell.parquet ? 'Relier un fichier Parquet pour ' : 'Charger un fichier pour '}
                  {cell.name}
                </Button>
              </div>
            ) : out && !isMd && (!isData || !editing || reading || out.error) ? (
              <>
                {cell.parquet && ready && (
                  <p className="muted px-4 py-2">
                    Aperçu de 50 lignes maximum · DuckDB interroge le fichier complet. Le fichier reste
                    lié à cet onglet.
                  </p>
                )}
                <OutputView
                  output={out}
                  cell={cell}
                  onEdit={isData && !cell.parquet && ready && !reading ? updateTable : undefined}
                  onSql={reading || !ready || running ? undefined : onSql}
                  onChart={reading || !ready || cell.parquet ? undefined : onChart}
                />
              </>
            ) : (
              !out &&
              (reading || isChart || (isData && !editing)) && (
                <div className="empty-out">
                  {isChart && !reading ? (
                    <Button variant="outline" size="sm" onClick={() => showSettings(true)}>
                      <Settings2 />
                      Configurer le graphique
                    </Button>
                  ) : (
                    <span>Aucun résultat. Lancez le calcul.</span>
                  )}
                </div>
              )
            )}
            {ready &&
              out.functions?.map((fn) => (
                <div key={fn.name} className="fn-row">
                  <div>
                    <FunctionSquare size={15} />
                    <code>{fn.signature}</code>
                    {fn.documentation && <span>{fn.documentation}</span>}
                  </div>
                  {!reading && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="visualize-btn"
                      onClick={() => useFunction(fn.name)}
                    >
                      Utiliser en TypeScript
                    </Button>
                  )}
                </div>
              ))}
            {!reading && !isChart && !isMd && (
              <button className="cell-foot" onClick={trace}>
                <GitFork size={13} />
                {inputs ? (
                  <>
                    {inputs.includes(',') ? 'Entrées' : 'Entrée'} <span>{inputs}</span>
                  </>
                ) : (
                  'Voir la provenance'
                )}
                <ChevronRight className="trace-hint" size={14} />
              </button>
            )}
          </>
        )
      )}
      {wrapSettings}
    </article>
  )
}
