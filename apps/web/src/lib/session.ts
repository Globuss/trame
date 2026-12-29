import {
  applyCommand,
  linkedFormat,
  linkedLabel,
  affectedCells,
  RevisionRegistry,
  type Cell,
  type Command,
  type DomainEvent,
  type Notebook,
  type Revision,
  type RevisionInput,
} from '@trame/domain'
import { KernelSession, type KernelLanguage, type KernelResult } from '@trame/kernels'
import type { ExecutionPort, ProfileExecution, RunnerProfile } from '../runners/application/execution'
import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'
import {
  planTableRead,
  tableResult,
  type TableRead,
  type TableReader,
  type TableSnapshot,
} from '@/lake/queries'
import { planAnomalies, planQuality, qualityVerdict, readVariation } from './quality'
import { nativeResult, runCell, previewFile } from './cellRuntime'
import { linkedFileBlocker } from './linkedSource'
import { publishOutput } from './resolveFunctions'
import { checkProfile, interactiveLanguages, usesSession } from '../runners/application/capabilities'
import { CellFailure, diagnose, type Diagnostic } from './cellFailure'
import { asTable } from './tabular'
import { liveNotebook, SqlHistory, versionedSources } from './sqlHistory'
import type { TableWrite } from './sqlMutation'
import { executionBlocks, executionPlan, prepareCalculation, prepareExecution } from './executionPlan'
import { affectedResults, modifiedWriteTarget, prepareSourceRefresh } from './refreshPlan'

export type Output = KernelResult & {
  ms: number
  view?: true
  revision?: number
  lake?: TableSnapshot
  mutation?: Revision['mutation']
  emptySchema?: Revision['emptySchema']
  stale?: boolean
  error?: string
  diagnostic?: Diagnostic
}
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
  environment?: RunnerProfile
  baseline?: { results: Record<string, Output>; time: string; names: Record<string, string> }
}
export function asError(e: unknown) {
  return e instanceof Error && e.message.trim() ? e.message : 'Une erreur est survenue.'
}
export { chartConfig } from './cellRuntime'

type Listener = () => void
type Edit = { doc: Notebook; type: Command['type'] }
function metadataOnly(type: Command['type']) {
  return type === 'cover' || type === 'rename'
}

const captions: Record<DomainEvent['type'], string> = {
  rename: 'Carnet renommé',
  cover: 'Couleur du carnet modifiée',
  convert: 'Cellule convertie',
  replace: 'Remplacement groupé',
  update: 'Cellule modifiée',
  insert: 'Cellule ajoutée',
  importCells: 'Fichier importé',
  remove: 'Cellule supprimée',
  move: 'Cellule déplacée',
}

/** A session is an in-memory projection of one notebook. No source or output travels on its event log. */
export class Session {
  readonly registry = new RevisionRegistry()
  sqlHistory: SqlHistory
  // Les références de fichier ne font partie ni du document ni de son historique.
  private readonly files = new Map<string, File>()
  private state: State
  private readonly subscribers = new Set<Listener>()
  private readonly undoStack: Edit[] = []
  private readonly redoStack: Edit[] = []
  private mergeKey = ''
  private mergeAt = 0
  private token = 0
  private tableRead?: AbortController
  private inspection?: AbortController

  constructor(
    doc: Notebook,
    example = false,
    private readonly browser: ExecutionPort = new KernelSession(),
    // Commun aux reprises locales. Un import ou une duplication repart avec
    // une identité distincte, indépendante de l'identifiant du fichier partagé.
    readonly localNotebookId: string = crypto.randomUUID(),
    private readonly tables: TableReader = lake,
  ) {
    this.sqlHistory = new SqlHistory(doc)
    this.state = { doc, results: {}, log: [], dirty: !example, example, interactive: false }
    // Only decode the built-in literals. Code and imported files never run on open.
    if (example) {
      for (const id of executionPlan(doc)) {
        const c = doc.cells.find((x) => x.id === id)!
        if (
          (c.type === 'data' && !linkedFormat(c)) ||
          (c.type === 'chart' && this.state.results[c.dependsOn[0]]) ||
          c.type === 'parameter'
        ) {
          const r = nativeResult(c, this.state.results[c.dependsOn[0]]?.value)
          this.state.results[id] = this.publish(c, r, 0)
        }
      }
    }
  }
  private isolated?: ProfileExecution
  private get kernels(): ExecutionPort {
    return this.isolated ?? this.browser
  }
  setEnvironment(next?: ProfileExecution) {
    if (this.state.running)
      throw new Error('Arrêtez le calcul en cours avant de changer d’environnement.')
    if (this.isolated?.profile.version === next?.profile.version) return
    this.inspection?.abort()
    this.kernels.dispose()
    this.isolated = next
    this.set(
      { environment: next?.profile, interactive: false, results: {}, baseline: undefined },
      this.record(next ? 'Profil Podman activé (' + next.profile.id + ')' : 'Retour au navigateur'),
    )
  }
  private revisionInputs(cell: Cell, pinned: readonly RevisionInput[]) {
    const inputs = cell.dependsOn.map((cellId) => {
      const input = this.state.results[cellId]
      if (!input?.revision || input.stale || input.error)
        throw new Error('Une entrée est indisponible. Relancez le calcul.')
      return { cellId, revision: input.revision }
    })
    if (pinned.length) {
      const current = new Map(inputs.map((i) => [i.cellId, i.revision]))
      inputs.push(...pinned.filter((i) => current.get(i.cellId) !== i.revision))
    }
    return inputs
  }
  private get runner() {
    const profile = this.isolated?.profile
    return profile && { id: profile.id, version: profile.version }
  }
  private publish(
    cell: Cell,
    result: KernelResult & { lake?: TableSnapshot },
    ms: number,
    pinned: readonly RevisionInput[] = [],
  ): Output {
    const inputs = this.revisionInputs(cell, pinned)
    // Seule cette révision devient une vue. Une prochaine exécution peut tenir en mémoire.
    const published = result.truncated ? { ...cell, view: true as const } : cell
    const view = result.transfer && this.state.doc.cells.find((c) => c.name === result.transfer?.name)
    const { revision, emptySchema } = this.registry.record(published, { ...result, ms }, inputs, {
      lake: result.lake,
      activeView: view && {
        id: view.id,
        type: view.type,
        name: view.name,
        view: view.view,
        lake: this.state.results[view.id]?.lake,
      },
      interactive: !result.lake && this.state.interactive && usesSession(cell, this.isolated?.profile),
      runner:
        !result.lake &&
        this.isolated &&
        cell.type !== 'chart' &&
        cell.type !== 'parameter' &&
        (cell.type !== 'data' || linkedFormat(cell))
          ? this.runner
          : undefined,
    })
    if (result.lake)
      this.sqlHistory.remember(result.lake.tableId, result.lake.versions, result.lake.snapshots)
    return {
      ...result,
      ms,
      revision,
      ...(emptySchema && { emptySchema }),
      ...(published.view && { view: true }),
    }
  }
  private publishWrite(
    live: Notebook,
    cell: Cell,
    write: TableWrite,
    result: KernelResult,
    ms: number,
    pinned: readonly RevisionInput[],
  ): State['results'] {
    const affected = affectedResults(live, write.target.id, this.state.results, 'write')
    const { target, writer } = this.registry.recordMutation(
      write.target,
      cell,
      { value: result.value, ms, emptySchema: write.schema, schema: result.schema },
      this.revisionInputs(cell, pinned),
      write.operation,
      { runner: this.runner },
    )
    return {
      ...this.invalidate(affected),
      [target.cellId]: {
        value: result.value,
        stdout: '',
        ms,
        revision: target.revision,
        mutation: target.mutation,
        emptySchema: target.emptySchema,
        schema: result.schema,
      },
      [writer.cellId]: {
        value: writer.value,
        stdout: result.stdout,
        ms,
        revision: writer.revision,
        mutation: writer.mutation,
      },
    }
  }
  activateVersionedTable(id: string, identity: string, table: LakeResult) {
    let source = this.state.doc.cells.find((c) => c.id === id)
    if (!source || !linkedFormat(source) || source.disabled || this.state.running)
      throw new Error('Rouvrez la table après le calcul pour actualiser les données.')
    if (source.lakeId && source.lakeId !== identity)
      throw new Error('Cette liaison désigne une autre table. Vérifiez la source du carnet.')
    if (table.version !== table.versions[0])
      throw new Error('Sélectionnez la dernière version de la table.')
    const current = this.state.results[id]
    if (this.ready(id) && current.lake?.tableId === identity && current.lake.version === table.version)
      return
    if (!source.lakeId) {
      this.dispatch({ type: 'update', id, patch: { lakeId: identity } })
      source = this.state.doc.cells.find((c) => c.id === id)!
    }
    const result = this.publish(source, tableResult(identity, table), 0)
    const results = { ...this.invalidate(affectedCells(liveNotebook(this.state.doc), id)), [id]: result }
    this.set({ results }, this.record('Table versionnée actualisée', id))
  }
  lostVersionedTable(id: string, correction = false) {
    const source = this.state.doc.cells.find((c) => c.id === id)
    if (!source?.lakeId) return
    const doc = correction ? liveNotebook(this.state.doc) : this.state.doc
    const affected = affectedCells(doc, id)
    if (this.state.running && affected.includes(this.state.running)) this.stop()
    this.sqlHistory.remember(source.lakeId, [])
    this.set({ results: this.invalidate(affected) })
  }
  restoreLinkedFile(id: string) {
    if (this.state.running) throw new Error('Attendez la fin du calcul en cours.')
    this.dispatch({ type: 'update', id, patch: { lakeId: undefined } })
  }
  hasFile(id: string) {
    return this.files.has(id)
  }
  linkedFile(id: string) {
    return this.files.get(id)
  }
  private detachMissing(doc: Notebook) {
    for (const id of this.files.keys()) {
      if (!doc.cells.some((c) => c.id === id && linkedFormat(c))) {
        this.files.delete(id)
        this.isolated?.releaseFiles?.()
      }
    }
  }
  // Valider l’aperçu avant de modifier le document. En cas d’échec conserver
  // le fichier précédent et toutes les sorties qui lui sont liées.
  async attachFile(cell: Cell, file: File, index: number) {
    const { doc, running } = this.state
    if (running) throw new Error('Attendez la fin du calcul en cours.')
    const format = linkedFormat(cell)
    const label = linkedLabel(cell)
    if (
      !format ||
      cell.type !== 'data' ||
      cell.source ||
      !file.name.toLowerCase().endsWith('.' + format)
    )
      throw new Error('Choisissez un fichier ' + (label ?? 'CSV, TSV ou Parquet') + '.')
    const previous = doc.cells.find((c) => c.id === cell.id)
    if (previous?.lakeId)
      throw new Error(
        'Revenez au fichier lié dans l’historique de la table avant de changer de fichier.',
      )
    if (previous?.disabled || cell.disabled)
      throw new Error('Réactivez la cellule avant de charger un fichier ' + label + '.')
    if (previous && linkedFormat(previous) !== format) {
      if (previous.type === 'data' && !linkedFormat(previous)) {
        const blocker = linkedFileBlocker(doc, previous)
        if (blocker)
          throw new Error(
            '« ' + blocker.name + ' » utilise ce tableau. Liez le fichier dans une autre cellule.',
          )
        if (previous.name !== cell.name) throw new Error('La destination a changé. Relancez l’import.')
      } else if (previous.type !== 'markdown' || previous.source)
        throw new Error('Choisissez une cellule vide ou une source ' + label + '.')
    }
    const token = ++this.token
    this.set({ running: cell.id })
    const start = performance.now()
    try {
      const sample = await previewFile(this.kernels, file)
      if (token !== this.token) return false
      if (!asTable(sample.value)?.length) {
        this.isolated?.releaseFiles?.()
        throw new Error(
          'Aperçu ' + label + ' indisponible. Vérifiez le contenu et le nombre de colonnes.',
        )
      }
      this.set({ running: undefined })
      if (!previous) this.dispatch({ type: 'insert', cell, index })
      else if (!linkedFormat(previous))
        this.dispatch({
          type: 'convert',
          id: cell.id,
          to: 'data',
          parquet: cell.parquet,
          delimited: cell.delimited,
          name: cell.name,
          dependsOn: [],
          source: '',
        })
      const result = this.publish(
        previous && linkedFormat(previous) ? previous : cell,
        sample,
        Math.round(performance.now() - start),
      )
      this.files.set(cell.id, file)
      const results = {
        ...this.invalidate(affectedCells(liveNotebook(this.state.doc), cell.id)),
        [cell.id]: result,
      }
      this.set({ results }, this.record('Fichier ' + label + ' lié', cell.id, result.ms))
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
    if (interactive && this.isolated && !interactiveLanguages(this.isolated.profile).length)
      throw new Error('Ce profil ne propose pas le mode interactif.')
    this.stop()
    this.kernels.dispose()
    this.set(
      { interactive, results: {} },
      this.record(interactive ? 'Session interactive démarrée' : 'Retour au mode reproductible'),
    )
  }
  async queryKernel(
    language: KernelLanguage,
    action: 'complete' | 'inspect',
    source: string,
    cursor: number,
  ) {
    if (!this.state.interactive || this.state.running) return
    return this.isolated?.queryKernel?.(language, action, source, cursor)
  }
  release() {
    this.stop()
    if (this.state.interactive) this.setInteractive(false)
    else this.isolated?.dispose()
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
    this.set({ localVersion: id }, this.record('Sauvegarde du carnet créée'))
  }
  versionDeleted(id: string) {
    if (this.state.localVersion === id)
      this.set({ localVersion: undefined }, this.record('Sauvegarde du carnet supprimée'))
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
    const edit = from.pop()
    if (!edit) return
    to.push({ doc: this.state.doc, type: edit.type })
    this.mergeKey = ''
    const restored = edit.doc
    const patch = { doc: restored, dirty: true, localVersion: undefined }
    const activity = this.record(redo ? 'Modification rétablie' : 'Modification annulée')
    if (metadataOnly(edit.type)) return this.set(patch, activity)
    this.stop()
    if (this.state.interactive) this.kernels.dispose()
    const previous = new Map(this.state.doc.cells.map((c) => [c.id, c]))
    const results: State['results'] = {}
    // Keep only outputs whose source, bindings and entire input chain are unchanged.
    const cells = new Map(restored.cells.map((c) => [c.id, c]))
    const { live, plan } = prepareExecution(restored)
    const inputs = new Map(live.cells.map((c) => [c.id, c.dependsOn]))
    for (const id of plan) {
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
        a.view === b.view &&
        a.lakeId === b.lakeId &&
        a.disabled === b.disabled &&
        linkedFormat(a) === linkedFormat(b) &&
        JSON.stringify(a.bindings) === JSON.stringify(b.bindings) &&
        a.dependsOn.length === b.dependsOn.length &&
        b.dependsOn.every(
          (d, i) => a.dependsOn[i] === d && previous.get(d)?.name === cells.get(d)?.name,
        ) &&
        inputs.get(id)!.every((d) => results[d])
      ) {
        results[id] = out
      }
    }
    this.detachMissing(restored)
    this.set({ ...patch, results: this.state.interactive ? {} : results }, activity)
  }
  private invalidate(ids: string[], blocked?: ReadonlyMap<string, Cell>) {
    let results = this.state.results
    for (const id of ids) {
      if (!results[id]) continue
      const discard = results[id].error || blocked?.has(id)
      if (!discard && results[id].stale) continue
      if (results === this.state.results) results = { ...results }
      // Une branche désactivée n'a plus de résultat courant. Le registre
      // garde ses versions pour les requêtes historiques explicites.
      if (discard) delete results[id]
      else results[id] = { ...results[id], stale: true }
    }
    return results
  }
  dispatch(cmd: Command, { separateUndo = false } = {}) {
    const { doc, running } = this.state
    if (cmd.type === 'cover' && cmd.cover === doc.cover) return
    if (cmd.type === 'rename' && cmd.title === doc.title) return
    const field = cmd.type === 'update' ? Object.keys(cmd.patch).join() : ''
    const toggle = cmd.type === 'update' && Object.hasOwn(cmd.patch, 'disabled') ? cmd : undefined
    if (
      toggle &&
      field === 'disabled' &&
      doc.cells.some((c) => c.id === toggle.id && c.disabled === toggle.patch.disabled)
    )
      return
    const { notebook, event } = applyCommand(doc, cmd)
    if (cmd.type === 'convert' || (cmd.type === 'update' && 'lakeId' in cmd.patch)) {
      const before = doc.cells.find((c) => c.id === cmd.id)!
      const after = notebook.cells.find((c) => c.id === cmd.id)!
      if (before.lakeId !== after.lakeId) {
        const pinned = doc.cells.find(
          (c) =>
            c.dependsOn.includes(before.id) &&
            versionedSources(c).some((t) => t.name === before.name && t.revision !== undefined),
        )
        if (pinned)
          throw new Error(
            'Retirez la version fixe dans « ' + pinned.name + ' » avant de changer de table.',
          )
      }
    }
    if (!metadataOnly(cmd.type)) {
      this.stop()
      this.detachMissing(notebook)
    }
    const sourceId = cmd.type === 'update' && field === 'source' ? cmd.id : ''
    const merge = separateUndo ? '' : sourceId
    const coalesce = merge !== '' && merge === this.mergeKey && performance.now() - this.mergeAt < 600
    if (!coalesce) {
      this.undoStack.push({ doc, type: cmd.type })
      if (this.undoStack.length > 35) this.undoStack.shift()
    }
    this.mergeKey = merge
    this.mergeAt = performance.now()
    this.redoStack.length = 0
    let ids = event.invalidated
    // Une requête figée conserve sa sortie si la source est modifiée ou désactivée,
    // tandis qu'un renommage ou une suppression doit invalider le lien.
    const change = sourceId || (field === 'disabled' && toggle?.id)
    if (
      ids.length > 1 &&
      change &&
      ids.some((id) => this.state.results[id] && !this.state.results[id].stale)
    ) {
      const live = liveNotebook(doc, change)
      if (live !== doc) ids = affectedCells(live, change)
    } else if (cmd.type === 'replace') {
      const live = liveNotebook(doc)
      if (live !== doc) ids = [...new Set(cmd.changes.flatMap(({ id }) => affectedCells(live, id)))]
    }
    const blocked = ids.some((id) => this.state.results[id]) ? executionBlocks(notebook) : undefined
    let results = this.invalidate(ids, blocked)
    // Un noyau partagé peut aussi contenir des variables implicites qui ne
    // figurent pas dans le graphe. Les effacer lors de la désactivation.
    if (
      this.state.interactive &&
      toggle?.patch.disabled &&
      notebook.cells.some((c) => c.id === toggle.id && c.type !== 'markdown')
    ) {
      if (!running) this.kernels.dispose()
      results = {}
    }
    if ((event.type === 'remove' || event.type === 'convert') && event.cellId) {
      if (results === this.state.results) results = { ...results }
      delete results[event.cellId]
    }
    const caption = toggle
      ? toggle.patch.disabled
        ? 'Cellule désactivée'
        : 'Cellule réactivée'
      : captions[event.type]
    this.set(
      { doc: notebook, dirty: true, example: false, results, localVersion: undefined },
      coalesce ? undefined : { at: event.at, type: caption, id: event.cellId },
    )
  }
  stop() {
    this.inspection?.abort()
    if (!this.state.running) return
    this.token++
    this.tableRead?.abort()
    this.kernels.dispose()
    this.set({ running: undefined }, this.record('Exécution interrompue', this.state.running))
  }
  clear() {
    this.stop()
    this.kernels.dispose()
    this.registry.clear()
    this.sqlHistory = new SqlHistory(this.state.doc)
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
    return this.execute(id, 'preview')
  }
  run(target?: string) {
    return this.execute(target, 'run')
  }
  refresh() {
    return this.execute(undefined, 'refresh')
  }
  private ready(id: string) {
    const output = this.state.results[id]
    return !!output?.revision && !output.stale && !output.error
  }
  refreshPlan(sourceId: string) {
    if (!this.ready(sourceId)) return []
    return prepareSourceRefresh(this.state.doc, sourceId).plan.filter((id) => !this.ready(id))
  }
  refreshDependents(sourceId: string) {
    return this.execute(sourceId, 'refresh')
  }
  private fail(cell: Cell, error: unknown, ms: number): never {
    const diagnostic = diagnose(cell, error)
    this.set(
      {
        running: undefined,
        results: {
          ...this.state.results,
          [cell.id]: { ms, stdout: '', error: asError(error), diagnostic, value: null },
        },
      },
      this.record('Échec du calcul', cell.id, ms),
    )
    throw new CellFailure(cell.id, cell.name, diagnostic)
  }

  // Vérifier le plan avant la première écriture, y compris si la référence
  // à une ancienne session se trouve plus bas dans le carnet.
  private prepareReplay(
    plan: string[],
    cells: ReadonlyMap<string, Cell>,
    target: string | undefined,
    full: boolean,
  ) {
    const rebuild = new Set<string>()
    for (const id of plan) {
      const cell = cells.get(id)!
      if (cell.type !== 'sql' || (!full && id !== target && this.ready(id))) continue
      try {
        this.sqlHistory.requireAttached(cell)
        if (full || id === target) continue
        const table = modifiedWriteTarget(cell, cells, this.state.results)
        if (!table) continue
        if (target)
          throw new Error(
            'Cette écriture pourrait modifier deux fois la même table. Utilisez « Tout exécuter » pour repartir des données d’origine ou lancez directement la cellule d’écriture.',
          )
        rebuild.add(table)
      } catch (error) {
        this.fail(cell, error, 0)
      }
    }
    return rebuild
  }
  private async queryTable({ source, version, sql }: TableRead, signal: AbortSignal) {
    const result = await this.tables.query(
      this.localNotebookId + '/' + source.id,
      source.lakeId,
      version,
      sql,
      sql ? source.name : undefined,
      signal,
    )
    return tableResult(source.lakeId, result)
  }
  private async readTable(plan: TableRead) {
    const controller = new AbortController()
    this.tableRead = controller
    try {
      return await this.queryTable(plan, controller.signal)
    } finally {
      if (this.tableRead === controller) this.tableRead = undefined
    }
  }
  // Lecture à la demande. Ne jamais relancer les cellules amont ni publier ces lignes.
  async inspectAnomalies(id: string, expected: Output, cancel?: AbortSignal) {
    const { doc, results, running } = this.state
    if (running || (this.inspection && !this.inspection.signal.aborted))
      throw new Error('Un calcul est en cours.')
    const cells = new Map(doc.cells.map((c) => [c.id, c]))
    const { query, table } = planAnomalies(cells.get(id), expected, cells, results)
    const controller = new AbortController()
    const signal = cancel ? AbortSignal.any([controller.signal, cancel]) : controller.signal
    signal.throwIfAborted()
    this.inspection = controller
    try {
      let result: KernelResult
      if (table) {
        const snapshot = await this.queryTable(table, signal)
        if (snapshot.lake.version !== table.version) throw new Error('Version inattendue.')
        result = snapshot
      } else {
        const active = new Map(liveNotebook(doc).cells.map((c) => [c.id, c]))
        const calculation = prepareCalculation(
          query,
          query,
          cells,
          this.registry,
          this.sqlHistory,
          results,
          active,
          this.localNotebookId,
        )
        result = await runCell(calculation, cells, results, this.files, this.kernels, false, signal)
      }
      signal.throwIfAborted()
      const rows = asTable(result.value)
      if (this.state.results[id] !== expected || !rows?.length || rows.length > 20 || result.truncated)
        throw new Error('Le détail ne correspond plus au contrôle.')
      return rows
    } finally {
      if (this.inspection === controller) this.inspection = undefined
    }
  }
  private async execute(target: string | undefined, mode: 'run' | 'preview' | 'refresh') {
    const { doc } = this.state
    if (this.state.running) return
    this.inspection?.abort()
    const selective = mode === 'refresh' && target !== undefined
    const token = ++this.token
    const { live, plan } = selective ? prepareSourceRefresh(doc, target) : prepareExecution(doc, target)
    if (!target && !plan.length && doc.cells.some((c) => c.disabled && c.type !== 'markdown')) return
    if (!plan.length) throw new Error('Ajoutez une cellule de calcul, de données ou de graphique.')
    const cells = new Map(doc.cells.map((c) => [c.id, c]))
    if (mode !== 'preview') {
      checkProfile(
        plan.map((id) => cells.get(id)!),
        this.isolated?.profile,
        this.state.interactive,
      )
    }
    const active = live === doc ? cells : new Map(live.cells.map((c) => [c.id, c]))
    const full = !target && (mode === 'run' || this.state.interactive)
    const rebuild = mode === 'preview' ? undefined : this.prepareReplay(plan, active, target, full)
    if (this.state.interactive && !target) {
      this.kernels.dispose()
      this.set({ results: {} })
    }
    for (const id of plan) {
      if (this.token !== token) return
      const cell = cells.get(id)!
      const reuse = mode === 'refresh' || (id !== target && (target !== undefined || linkedFormat(cell)))
      if (reuse && !(full && cell.lakeId) && this.ready(id) && !rebuild?.has(id)) continue
      const native = cell.type === 'chart' || cell.type === 'data' || cell.type === 'parameter'
      if (mode === 'preview' && (!native || linkedFormat(cell))) {
        this.set({ running: undefined })
        throw new Error('Exécutez la source « ' + cell.name + ' » pour actualiser le graphique.')
      }
      const affected = affectedResults(live, id, this.state.results, 'calculation')
      this.set({ running: id, results: this.invalidate(affected) })
      const start = performance.now()
      try {
        if (cell.type === 'markdown') continue
        // Une écriture antérieure du même plan peut avoir périmé un lecteur
        // déjà exécuté. Ne jamais transmettre sa valeur au moteur suivant.
        const stale = active.get(id)!.dependsOn.find((dep) => this.state.results[dep]?.stale)
        if (stale)
          throw new Error(
            'Une écriture a périmé « ' +
              cells.get(stale)!.name +
              ' ». Relancez cette entrée ou placez sa lecture après l’écriture.',
          )
        const control = cell.type === 'quality' ? planQuality(cell, cells) : undefined
        const task = control?.query ?? cell
        // Python lit une projection préparée par son plan de calcul, jamais un aperçu DuckLake.
        const table = task.type === 'python' ? undefined : planTableRead(task, cells, this.state.results)
        const calculation = table
          ? { cell: task }
          : prepareCalculation(
              task,
              control?.query ?? active.get(id)!,
              cells,
              this.registry,
              this.sqlHistory,
              this.state.results,
              active,
              this.localNotebookId,
            )
        const { sql } = calculation
        const pending = table
          ? control?.rule.kind === 'variation'
            ? readVariation(table, control.rule, (plan) => {
                if (token !== this.token) throw new Error('Calcul interrompu.')
                return this.readTable(plan)
              })
            : this.readTable(table)
          : runCell(
              calculation,
              cells,
              this.state.results,
              this.files,
              this.kernels,
              this.state.interactive && usesSession(cell, this.isolated?.profile),
            )
        const result = 'then' in pending ? await pending : pending
        if (token !== this.token) return
        if (control) {
          const verdict = qualityVerdict(result.value)
          if (
            result.truncated ||
            !verdict ||
            (verdict.anomalies && verdict.status !== control.rule.severity)
          )
            throw new Error('Le moteur n’a pas renvoyé un bilan complet du contrôle.')
        }
        if (result.truncated && !table && !sql?.allowPreview)
          throw new Error('Le moteur a renvoyé un aperçu au lieu du résultat complet.')
        const ms = Math.round(performance.now() - start)
        const results = sql?.write
          ? this.publishWrite(live, active.get(id)!, sql.write, result, ms, sql.inputs)
          : publishOutput(this.state.results, id, this.publish(active.get(id)!, result, ms, sql?.inputs))
        this.set(
          { results },
          this.record(sql?.write ? 'Version de table créée' : 'Exécution réussie', id, ms),
        )
      } catch (e) {
        if (token !== this.token) return
        this.fail(cell, e, Math.round(performance.now() - start))
      }
    }
    if (token === this.token) this.set({ running: undefined })
  }
}
