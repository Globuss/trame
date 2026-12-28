import * as ui from '@/components/ui/notebook'
import { useState, Suspense, lazy, type ReactNode } from 'react'
import { Disclosure } from '@/components/ui/disclosure'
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
  ConditionalDialog,
  DialogClose,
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
            <>
              <label className={ui.formField}>
                Titre du graphique
                <input
                  value={config.title}
                  onChange={(e) => setConfig({ ...config, title: e.target.value })}
                />
              </label>
              <label className={ui.formField}>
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
          ) : (
            cell.type !== 'data' &&
            cell.type !== 'markdown' && (
              <fieldset>
                <legend className="font-medium text-sm">Entrées liées</legend>
                <p className={ui.muted + ' ' + 'my-2'}>
                  {cell.type === 'sql'
                    ? 'Les tableaux deviennent des tables SQL. Insérez un paramètre avec @ ou (SELECT value FROM nom).'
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
export function CellView({
  cell,
  index,
  state,
  session,
  reading,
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
  const [settings, showSettings] = useState(cell.type === 'parameter' && autoFocus && !reading)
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
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={'Options de ' + cell.name}
          className={ui.tool}
        >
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
  const consumers = doc.cells.filter((c) => c.dependsOn.includes(cell.id))
  const inputs = cell.dependsOn
    .map((id) => doc.cells.find((c) => c.id === id)?.name)
    .filter(Boolean)
    .join(', ')
  const editor = (
    <Suspense
      fallback={
        <pre
          className={isMd ? 'min-h-21 p-3 text-xs overflow-auto' : 'min-h-11 p-3 text-xs overflow-auto'}
        >
          {cell.source || 'Chargement de l’éditeur…'}
        </pre>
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
        data-note=""
        className="group/note relative py-1 text-[1rem] leading-relaxed wrap-anywhere text-subtle @max-[545px]:text-sm [&:has(>div:last-child>button)]:pr-16 pointer-coarse:pr-0 pointer-coarse:has-[button]:pb-7"
        aria-label={'Note ' + cell.name}
        onDoubleClick={(e) => {
          if (!reading && !(e.target as Element).closest('a,button')) edit(true)
        }}
      >
        <Note source={cell.source} doc={doc} results={results} />
        {!reading && (
          <div className="absolute right-0 top-0 flex rounded-md bg-background opacity-0 transition-opacity group-hover/note:opacity-100 group-focus-within/note:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:top-auto pointer-coarse:-bottom-1 pointer-coarse:opacity-100">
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
      aria-busy={executing}
      className="overflow-clip rounded-lg border transition-[border-color,box-shadow] duration-150 hover:border-input focus-within:border-ring/70 focus-within:ring-2 focus-within:ring-active aria-busy:border-ring"
      aria-label={types[cell.type] + ' ' + cell.name}
    >
      {!reading && (
        <div className="flex h-11 items-center gap-1.5 border-b bg-muted/70 animate-in fade-in duration-150 ease-paper px-2.5 text-xs last:border-0 @max-[545px]:gap-1 @max-[545px]:px-1.5">
          {!isMd && !isParam && (
            <IconButton
              className="size-7 rounded-md border border-border bg-background text-foreground hover:border-ring/60 hover:bg-active hover:text-primary [&>svg]:size-3.5!"
              disabled={!!running && !executing}
              label={executing ? 'Arrêter' : 'Exécuter ' + cell.name + ' (Maj + Entrée)'}
              onClick={executing ? () => session.stop() : run}
            >
              {executing ? <Square fill="currentColor" /> : <Play fill="currentColor" />}
            </IconButton>
          )}
          <button
            className="group/settings flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-ui font-semibold whitespace-nowrap text-heading transition-colors hover:bg-paper focus-visible:bg-paper @max-[545px]:gap-1 @max-[545px]:px-1 @max-[545px]:text-xs @max-[375px]:[&>svg:first-child]:hidden"
            onClick={() => showSettings(true)}
            aria-label={'Configurer ' + cell.name}
            aria-description={
              cell.type === 'sql' ? 'Moteur SQL ' + sqlEngines[cell.engine ?? 'sqlite'] : undefined
            }
            aria-haspopup="dialog"
          >
            <Glyph type={cell.type} />
            {isMd && autoFocus ? 'Texte' : cell.parquet ? 'Parquet' : types[cell.type]}
            {cell.type === 'sql' && (
              <span className="shrink-0 text-caption font-normal text-muted-foreground">
                {sqlEngines[cell.engine ?? 'sqlite']}
              </span>
            )}
            <span className="ml-0.5 truncate border-l border-input pl-2.5 font-mono text-xs font-normal text-subtle @max-[545px]:hidden">
              {cell.name}
            </span>
            <Settings2
              className="text-primary opacity-0 transition-opacity group-hover/settings:opacity-100 group-focus-visible/settings:opacity-100 @max-[545px]:hidden"
              size={14}
            />
          </button>
          <div className="ml-auto flex items-center gap-px @max-[545px]:gap-0 [&_button[data-size=icon-sm]]:size-7.5 @max-[545px]:[&_button[data-size=icon-sm]]:size-7">
            {!isMd && out?.revision && (
              <button
                className="mr-1 min-h-7 rounded-md px-1.5 font-mono text-caption text-muted-foreground hover:bg-active hover:text-primary focus-visible:bg-active @max-[545px]:mr-0 @max-[545px]:px-1"
                aria-label={'Voir les versions de ' + cell.name + ', version ' + out.revision}
                title="Historique du résultat"
                onClick={() => explore(cell.id)}
              >
                v{out.revision}
              </button>
            )}
            {executing ? (
              <LoaderCircle className="animate-spin size-4 text-primary" />
            ) : out?.stale ? (
              <span className="mr-1 text-xs text-warning @max-[545px]:text-caption">À relancer</span>
            ) : (
              ready &&
              !isParam &&
              !isData &&
              !isChart && (
                <span className="mr-2 flex items-center gap-1 text-caption whitespace-nowrap text-primary tabular-nums @max-[545px]:hidden">
                  <Check size={14} />
                  {out.ms > 0 ? out.ms + ' ms' : '< 1 ms'}
                </span>
              )
            )}
            {isChart && (
              <div
                className="mr-1 flex gap-0.5 border-r pr-2 @max-[545px]:pr-1"
                role="group"
                aria-label="Type de graphique"
              >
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
                label={inputs ? 'Données du graphique, source ' + inputs : 'Voir les dépendances'}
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
              <IconButton
                expanded={!collapsed}
                label={collapsed ? 'Déplier' : 'Replier'}
                onClick={() => collapse(!collapsed)}
              >
                <ChevronDown
                  className={
                    collapsed
                      ? '-rotate-90 transition-transform duration-200'
                      : 'transition-transform duration-200'
                  }
                />
              </IconButton>
            )}
            {tools}
          </div>
        </div>
      )}
      {reading && !isMd && !isParam && !isChart && (
        <div className="animate-in fade-in duration-150 px-4 pt-3.5 pb-1 text-sm font-medium wrap-anywhere first-letter:uppercase">
          {cell.name.replace(/^a_/, 'à_').replaceAll('_', ' ')}
        </div>
      )}
      <Disclosure open={visible}>
        {isParam ? (
          <ParameterField cell={cell} session={session} disabled={reading} />
        ) : (
          <>
            {!reading &&
              cell.bindings?.map((binding) => {
                const origin = doc.cells.find((c) => c.id === binding.cellId)!
                const output = results[binding.cellId]
                const fn = output?.functions?.find((f) => f.name === binding.name)
                return (
                  <div key={binding.alias} className={ui.fnRow}>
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
                        Python ({origin.name}){output?.revision && ' v' + output.revision}
                        {output?.stale ? ', à relancer' : !fn && output ? ', indisponible' : ''}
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
            {!reading && !isChart && (!isData || editing) && (
              <div className="min-h-11 bg-editor animate-in fade-in duration-150 [&_.cm-editor]:transition-shadow [&_.cm-focused]:shadow-[inset_3px_0_0_var(--color-ring)] [&_.cm-editor]:[font-variant-ligatures:none] @max-[545px]:[&_.cm-scroller]:text-xs [&_.cm-placeholder]:font-sans [&_.cm-placeholder]:text-ui [&_.cm-placeholder]:text-muted-foreground">
                {editor}
              </div>
            )}
            {out?.stale && reading ? (
              <p className="mr-1 text-xs text-warning @max-[545px]:text-caption px-4 py-3">
                Résultat à actualiser
              </p>
            ) : isData && !hasData && !editing && !reading ? (
              <div className="grid min-h-27 place-items-center text-ui text-muted-foreground [&_button]:h-auto [&_button]:max-w-full [&_button]:wrap-anywhere [&_button]:whitespace-normal">
                <Button variant="outline" size="sm" onClick={replace}>
                  <Upload />
                  {cell.parquet ? 'Relier un fichier Parquet pour ' : 'Charger un fichier pour '}
                  {cell.name}
                </Button>
              </div>
            ) : out && !isMd && (!isData || !editing || reading || out.error) ? (
              <>
                {cell.parquet && ready && (
                  <p className={ui.muted + ' ' + 'px-4 py-2'}>
                    Aperçu de 50 lignes maximum. DuckDB interroge le fichier complet. Le fichier reste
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
                <div className="grid min-h-27 place-items-center text-ui text-muted-foreground [&_button]:h-auto [&_button]:max-w-full [&_button]:wrap-anywhere [&_button]:whitespace-normal">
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
                <div key={fn.name} className={ui.fnRow}>
                  <div>
                    <FunctionSquare size={15} />
                    <code>{fn.signature}</code>
                    {fn.documentation && <span>{fn.documentation}</span>}
                  </div>
                  {!reading && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className={ui.visualizeBtn}
                      onClick={() => useFunction(fn.name)}
                    >
                      Utiliser en TypeScript
                    </Button>
                  )}
                </div>
              ))}
            {!reading && !isChart && !isMd && (inputs || consumers.length > 0) && (
              <button
                className="flex w-full items-center gap-2 border-t px-4 py-2 text-left text-xs wrap-anywhere text-muted-foreground transition-colors hover:bg-paper focus-visible:bg-paper focus-visible:-outline-offset-2 [&_span]:font-mono [&_span]:text-subtle"
                onClick={trace}
              >
                <GitFork size={13} />
                {inputs ? (
                  <>
                    Calculé à partir de <span className="truncate">{inputs}</span>
                  </>
                ) : (
                  <>
                    Utilisé par{' '}
                    <span className="truncate">{consumers.map((c) => c.name).join(', ')}</span>
                  </>
                )}
                <ChevronRight className="ml-auto text-muted-foreground" size={14} />
              </button>
            )}
          </>
        )}
      </Disclosure>
      {wrapSettings}
    </article>
  )
}
