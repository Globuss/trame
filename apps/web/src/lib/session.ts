import {
  applyCommand,
  affectedCells,
  planExecution,
  parseParameter,
  RevisionRegistry,
  type Cell,
  type Command,
  type DomainEvent,
  type Notebook,
} from '@trame/domain'
import { KernelSession, type KernelResult } from '@trame/kernels'
import { asTable } from './tabular'

export type Output = KernelResult & { ms: number; revision?: number; stale?: boolean; error?: string }
export type Activity = { at: string; type: string; id?: string; ms?: number }
type State = {
  doc: Notebook
  results: Record<string, Output>
  log: Activity[]
  running?: string
  dirty: boolean
  localVersion?: string
  example: boolean
  interactive: boolean
  baseline?: { results: Record<string, Output>; time: string; names: Record<string, string> }
}
export function asError(e: unknown) {
  return e instanceof Error && e.message.trim() ? e.message : 'Une erreur est survenue.'
}
export function chartConfig(cell: Cell) {
  const obj = JSON.parse(cell.source)
  if (
    !obj ||
    ['title', 'x', 'y', 'unit', 'compare', 'kind'].some((k) => typeof obj[k] !== 'string') ||
    !['line', 'bar'].includes(obj.kind) ||
    (obj.indicator !== undefined && !['sum', 'average', 'last', 'none'].includes(obj.indicator))
  )
    throw new Error('Configuration du graphique invalide.')
  return { indicator: 'sum', ...obj } as {
    title: string
    x: string
    y: string
    unit: string
    compare: string
    kind: 'line' | 'bar'
    indicator?: 'sum' | 'average' | 'last' | 'none'
  }
}
function nativeResult(cell: Cell, input: unknown): KernelResult {
  if (cell.type === 'parameter') return { value: parseParameter(cell.source).value, stdout: '' }
  if (cell.type === 'data') {
    if (!cell.source.trim())
      throw new Error('Choisissez un fichier CSV ou Excel pour remplir « ' + cell.name + ' ».')
    const value = JSON.parse(cell.source)
    if (
      !Array.isArray(value) ||
      value.some((row) => !row || Array.isArray(row) || typeof row !== 'object')
    )
      throw new Error('Données attendues sous forme de liste d’objets JSON.')
    return { value, stdout: '' }
  }
  const { x, y, compare } = chartConfig(cell)
  const rows = asTable(input)
  if (!rows?.length || !x || !y)
    throw new Error('Choisissez une source, un axe et une série dans les réglages du graphique.')
  if (rows.length > 1000) throw new Error('Limitez le résultat à 1 000 lignes avant de le tracer.')
  if (
    rows.some(
      (row) => row[x] == null || !Number.isFinite(row[y]) || (compare && !Number.isFinite(row[compare])),
    )
  )
    throw new Error('Vérifiez les colonnes du graphique. Les séries doivent être numériques.')
  return { value: rows, stdout: '' }
}

type Listener = () => void
const captions: Record<DomainEvent['type'], string> = {
  rename: 'Carnet renommé',
  convert: 'Cellule convertie',
  replace: 'Remplacement groupé',
  update: 'Cellule modifiée',
  insert: 'Cellule ajoutée',
  remove: 'Cellule supprimée',
  move: 'Cellule déplacée',
}

/** A session is an in-memory projection of one notebook. No source or output travels on its event log. */
export class Session {
  readonly registry = new RevisionRegistry()
  // Les références de fichier ne font partie ni du document ni de son historique.
  private readonly files = new Map<string, File>()
  private state: State
  private readonly subscribers = new Set<Listener>()
  private readonly undoStack: Notebook[] = []
  private readonly redoStack: Notebook[] = []
  private mergeKey = ''
  private mergeAt = 0
  private token = 0

  constructor(
    doc: Notebook,
    example = false,
    private readonly kernels: Pick<KernelSession, 'dispose' | 'run'> = new KernelSession(),
  ) {
    this.state = { doc, results: {}, log: [], dirty: !example, example, interactive: false }
    // Only decode the built-in literals. Code and imported files never run on open.
    if (example) {
      for (const id of planExecution(doc)) {
        const c = doc.cells.find((x) => x.id === id)!
        if ((c.type === 'data' && !c.parquet) || c.type === 'chart' || c.type === 'parameter') {
          const r = nativeResult(c, this.state.results[c.dependsOn[0]]?.value)
          this.state.results[id] = this.publish(c, r, 0)
        }
      }
    }
  }
  private publish(cell: Cell, result: KernelResult, ms: number): Output {
    const inputs = cell.dependsOn.map((cellId) => {
      const input = this.state.results[cellId]
      if (!input?.revision || input.stale || input.error)
        throw new Error('Une entrée est indisponible. Relancez le calcul.')
      return { cellId, revision: input.revision }
    })
    const { revision } = this.registry.record(cell, { ...result, ms }, inputs, {
      interactive: this.state.interactive && !cell.parquet && cell.engine !== 'duckdb',
    })
    return { ...result, ms, revision }
  }
  hasFile(id: string) {
    return this.files.has(id)
  }
  private detachMissing(doc: Notebook) {
    for (const id of this.files.keys()) {
      if (!doc.cells.some((c) => c.id === id && c.parquet)) this.files.delete(id)
    }
  }
  private previewFile(file: File) {
    return this.kernels.run('duckdb', 'SELECT * FROM source_parquet LIMIT 50', {}, false, undefined, {
      source_parquet: file,
    })
  }
  // Valider l’aperçu avant de modifier le document. En cas d’échec conserver
  // le fichier précédent et toutes les sorties qui lui sont liées.
  async attachParquet(cell: Cell, file: File, index: number) {
    const { doc, running } = this.state
    if (running) throw new Error('Attendez la fin du calcul en cours.')
    if (!cell.parquet || cell.type !== 'data' || cell.source || !/\.parquet$/i.test(file.name))
      throw new Error('Choisissez un fichier Parquet.')
    const previous = doc.cells.find((c) => c.id === cell.id)
    if (previous && !previous.parquet && (previous.type !== 'markdown' || previous.source))
      throw new Error('Choisissez une cellule vide ou une source Parquet.')
    const token = ++this.token
    this.set({ running: cell.id })
    const start = performance.now()
    try {
      const sample = await this.previewFile(file)
      if (token !== this.token) return false
      if (!asTable(sample.value)?.length)
        throw new Error('Aperçu Parquet indisponible. Vérifiez le contenu et le nombre de colonnes.')
      this.set({ running: undefined })
      if (!previous) this.dispatch({ type: 'insert', cell, index })
      else if (!previous.parquet)
        this.dispatch({
          type: 'convert',
          id: cell.id,
          to: 'data',
          parquet: true,
          name: cell.name,
          dependsOn: [],
          source: '',
        })
      const result = this.publish(
        previous?.parquet ? previous : cell,
        sample,
        Math.round(performance.now() - start),
      )
      this.files.set(cell.id, file)
      const results = this.invalidate(affectedCells(this.state.doc, cell.id))
      results[cell.id] = result
      this.set({ results }, this.record('Fichier Parquet lié', cell.id, result.ms))
      return true
    } finally {
      if (token === this.token && this.state.running) this.set({ running: undefined })
    }
  }
  capture() {
    const { doc, results } = this.state
    const ready = Object.fromEntries(Object.entries(results).filter(([, r]) => !r.error && !r.stale))
    if (!Object.keys(ready).length) throw new Error('Lancez un calcul avant de garder une référence.')
    this.set(
      {
        baseline: {
          results: ready,
          names: Object.fromEntries(doc.cells.map((c) => [c.id, c.name])),
          time: new Date().toISOString(),
        },
      },
      this.record('Référence prise en mémoire'),
    )
  }
  forget() {
    this.set({ baseline: undefined })
  }
  setInteractive(interactive: boolean) {
    this.stop()
    this.kernels.dispose()
    this.set(
      { interactive, results: {} },
      this.record(interactive ? 'Session interactive démarrée' : 'Retour au mode reproductible'),
    )
  }
  release() {
    this.stop()
    if (this.state.interactive) this.setInteractive(false)
  }
  snapshot = () => this.state
  subscribe = (cb: Listener) => {
    this.subscribers.add(cb)
    return () => {
      this.subscribers.delete(cb)
    }
  }
  private set(patch: Partial<State>, entry?: Activity) {
    const log = patch.log ?? this.state.log
    this.state = { ...this.state, ...patch, log: entry ? [entry, ...log].slice(0, 150) : log }
    this.subscribers.forEach((cb) => cb())
  }
  private record(type: string, id?: string, ms?: number): Activity {
    return { type, id, ms, at: new Date().toISOString() }
  }
  markExported() {
    this.mergeKey = ''
    this.set({ dirty: false }, this.record('Export demandé'))
  }
  markImported() {
    this.set({ dirty: false }, this.record('Fichier ouvert'))
  }
  markSaved(doc: Notebook, id: string) {
    if (this.state.doc !== doc) return
    this.mergeKey = ''
    this.set({ localVersion: id }, this.record('Version locale enregistrée'))
  }
  versionDeleted(id: string) {
    if (this.state.localVersion === id)
      this.set({ localVersion: undefined }, this.record('Version locale supprimée'))
  }
  logAction(label: string, id?: string) {
    this.set({}, this.record(label, id))
  }
  get canUndo() {
    return this.undoStack.length > 0
  }
  get canRedo() {
    return this.redoStack.length > 0
  }
  undo(redo = false) {
    const from = redo ? this.redoStack : this.undoStack
    const to = redo ? this.undoStack : this.redoStack
    if (!from.length) return
    this.stop()
    if (this.state.interactive) this.kernels.dispose()
    to.push(this.state.doc)
    this.mergeKey = ''
    const restored = from.pop()!
    const previous = new Map(this.state.doc.cells.map((c) => [c.id, c]))
    const results: State['results'] = {}
    // Keep only outputs whose source, bindings and entire input chain are unchanged.
    const cells = new Map(restored.cells.map((c) => [c.id, c]))
    for (const id of planExecution(restored)) {
      const a = previous.get(id),
        b = cells.get(id)!
      const out = this.state.results[id]
      if (
        a &&
        out &&
        a.source === b.source &&
        a.name === b.name &&
        a.type === b.type &&
        a.engine === b.engine &&
        a.parquet === b.parquet &&
        JSON.stringify(a.bindings) === JSON.stringify(b.bindings) &&
        a.dependsOn.length === b.dependsOn.length &&
        b.dependsOn.every((d, i) => a.dependsOn[i] === d && results[d])
      ) {
        results[id] = out
      }
    }
    this.detachMissing(restored)
    this.set(
      {
        doc: restored,
        results: this.state.interactive ? {} : results,
        dirty: true,
        localVersion: undefined,
      },
      this.record(redo ? 'Modification rétablie' : 'Modification annulée'),
    )
  }
  private invalidate(ids: string[]) {
    const results = { ...this.state.results }
    for (const id of ids) if (results[id]) results[id] = { ...results[id], stale: true }
    return results
  }
  dispatch(cmd: Command) {
    const { doc } = this.state
    const { notebook, event } = applyCommand(doc, cmd)
    this.stop()
    this.detachMissing(notebook)
    const merge = cmd.type === 'update' && Object.keys(cmd.patch).join() === 'source' ? cmd.id : ''
    const coalesce = merge !== '' && merge === this.mergeKey && performance.now() - this.mergeAt < 600
    if (!coalesce) {
      this.undoStack.push(doc)
      if (this.undoStack.length > 35) this.undoStack.shift()
    }
    this.mergeKey = merge
    this.mergeAt = performance.now()
    this.redoStack.length = 0
    const results = this.invalidate(event.invalidated)
    if ((event.type === 'remove' || event.type === 'convert') && event.cellId)
      delete results[event.cellId]
    this.set(
      { doc: notebook, dirty: true, example: false, results, localVersion: undefined },
      coalesce ? undefined : { at: event.at, type: captions[event.type], id: event.cellId },
    )
  }
  stop() {
    if (!this.state.running) return
    this.token++
    this.kernels.dispose()
    this.set({ running: undefined }, this.record('Exécution interrompue', this.state.running))
  }
  clear() {
    this.stop()
    this.kernels.dispose()
    this.registry.clear()
    this.files.clear()
    this.undoStack.length = this.redoStack.length = 0
    this.mergeKey = ''
    this.set(
      { results: {}, log: [], baseline: undefined },
      this.record('Résultats et historique effacés'),
    )
  }
  /** Visual edits may read ready results or literal rows but can never launch user code. */
  async previewChart(id: string) {
    if (!this.state.doc.cells.some((c) => c.id === id && c.type === 'chart'))
      throw new Error('Sélectionnez un graphique.')
    return this.execute(id, true)
  }
  run(target?: string) {
    return this.execute(target, false)
  }
  refresh() {
    return this.execute(undefined, false, true)
  }
  private async execute(target: string | undefined, preview: boolean, refresh = false) {
    const { doc } = this.state
    if (this.state.running) return
    const token = ++this.token
    const plan = planExecution(doc, target)
    if (!plan.length) throw new Error('Ajoutez une cellule de calcul, de données ou de graphique.')
    if (this.state.interactive && !target) {
      this.kernels.dispose()
      this.set({ results: {} })
    }
    const cells = new Map(doc.cells.map((c) => [c.id, c]))
    for (const id of plan) {
      if (this.token !== token) return
      const cell = cells.get(id)!
      const prev = this.state.results[id]
      if (cell.parquet && id !== target && prev?.revision && !prev.stale && !prev.error) continue
      if ((refresh || (target && id !== target)) && prev && !prev.error && !prev.stale) continue
      const native = cell.type === 'chart' || cell.type === 'data' || cell.type === 'parameter'
      if (preview && !native) {
        this.set({ running: undefined })
        throw new Error('Exécutez la source « ' + cell.name + ' » pour actualiser le graphique.')
      }
      this.set({ running: id, results: this.invalidate(affectedCells(doc, id)) })
      const start = performance.now()
      try {
        const bindings = (cell.bindings ?? []).map((binding) => {
          const producer = cells.get(binding.cellId)!
          const output = this.state.results[producer.id]
          if (
            producer.type !== 'python' ||
            output?.stale ||
            output?.error ||
            !output?.functions?.some((fn) => fn.name === binding.name)
          )
            throw new Error(
              'La fonction « ' +
                binding.name +
                ' » n’est plus disponible dans « ' +
                producer.name +
                ' ». Vérifiez la liaison.',
            )
          return { ...binding, source: producer.source }
        })
        // Une liaison de fonction ne donne pas accès à la valeur de sortie du producteur.
        const functionInputs = new Set(bindings.map((b) => b.cellId))
        const files: Record<string, File> = {}
        for (const dep of cell.dependsOn) {
          const input = cells.get(dep)!
          if (!input.parquet) continue
          const file = this.files.get(dep)
          if (!file || cell.engine !== 'duckdb')
            throw new Error('Reliez le fichier Parquet « ' + input.name + ' » à DuckDB.')
          files[input.name] = file
        }
        const inputs = Object.fromEntries(
          cell.dependsOn
            .filter((dep) => !functionInputs.has(dep) && !cells.get(dep)?.parquet)
            .map((dep) => {
              const input = cells.get(dep)!
              const value = this.state.results[dep]?.value
              return [
                input.name,
                cell.type === 'sql' && input.type === 'parameter' ? [{ value }] : value,
              ]
            }),
        )
        if (cell.type === 'markdown') continue
        const parquet = this.files.get(cell.id)
        if (cell.parquet && !parquet)
          throw new Error('Reliez un fichier Parquet à « ' + cell.name + ' ».')
        const result =
          cell.parquet && parquet
            ? await this.previewFile(parquet)
            : cell.engine === 'duckdb'
              ? await this.kernels.run('duckdb', cell.source, inputs, false, undefined, files)
              : cell.type === 'chart' || cell.type === 'data' || cell.type === 'parameter'
                ? nativeResult(cell, Object.values(inputs)[0])
                : bindings.length
                  ? await this.kernels.run(
                      cell.type,
                      cell.source,
                      inputs,
                      this.state.interactive,
                      bindings,
                    )
                  : this.state.interactive
                    ? await this.kernels.run(cell.type, cell.source, inputs, true)
                    : await this.kernels.run(cell.type, cell.source, inputs)
        if (token !== this.token) return
        const ms = Math.round(performance.now() - start)
        this.set(
          { results: { ...this.state.results, [id]: this.publish(cell, result, ms) } },
          this.record('Exécution réussie', id, ms),
        )
      } catch (e) {
        if (token !== this.token) return
        const error = asError(e)
        this.set(
          {
            running: undefined,
            results: { ...this.state.results, [id]: { ms: 0, stdout: '', error, value: null } },
          },
          this.record('Échec du calcul', id),
        )
        throw new Error('Erreur dans « ' + cell.name + ' ». Le calcul est arrêté.')
      }
    }
    if (token === this.token) this.set({ running: undefined })
  }
}
