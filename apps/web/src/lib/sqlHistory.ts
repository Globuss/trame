import {
  linkedLabel,
  sqlMutationTarget,
  sqlTables,
  type Cell,
  type Notebook,
  type Revision,
  type RevisionInput,
  type RevisionRegistry,
  type SqlTable,
} from '@trame/domain'
import type { Output } from './session'
import { emptyTableSql, prepareWrite, snapshotSql } from './sqlMutation'
import { canPreview, defineView, planViews, previewView } from './sqlViews'
import { MAX_INPUTS, MAX_SOURCE, type LakeSnapshot } from '@trame/execution-contract'

const parsed = new WeakMap<Cell, SqlTable[]>()

// Le graphe déclaré reste le contrôle d'accès. Seules ses branches vivantes
// participent à la planification et à l'invalidation des résultats.
export function versionedSources(cell: Cell): readonly SqlTable[] {
  if (cell.type !== 'sql') return []
  const cached = parsed.get(cell)
  if (cached) return cached
  const refs = /@v|\bversion\b/i.test(cell.source) ? sqlTables(cell.source) : []
  const sources = refs.some((t) => t.revision !== undefined) ? refs : []
  if (Object.isFrozen(cell)) parsed.set(cell, sources)
  return sources
}

export function liveNotebook(doc: Notebook, skip?: string): Notebook {
  let names: Map<string, string> | undefined
  let cells: Cell[] | undefined
  doc.cells.forEach((cell, index) => {
    if (cell.type !== 'sql' || cell.id === skip) return
    const sources = versionedSources(cell)
    if (!sources.length) return
    names ??= new Map(doc.cells.map((c) => [c.id, c.name]))
    const pinned = new Set(sources.map((t) => t.name))
    for (const t of sources) if (t.revision === undefined) pinned.delete(t.name)
    // INSERT INTO ventes SELECT ... FROM ventes@v1 écrit toujours sur la version courante.
    const target = sqlMutationTarget(cell.source)
    if (target) pinned.delete(target.name)
    const dependsOn = cell.dependsOn.filter((id) => !pinned.has(names!.get(id)!))
    if (dependsOn.length === cell.dependsOn.length) return
    cells ??= doc.cells.slice()
    cells[index] = { ...cell, dependsOn }
  })
  return cells ? { ...doc, cells } : doc
}

// Les numéros du registre recommencent à 1 après réouverture ou effacement.
// Un v1 de l'ancien carnet ne doit jamais désigner le v1 d'une nouvelle session.
export class SqlHistory {
  readonly #detached = new Map<string, Set<string>>()

  readonly #snapshots = new Map<
    string,
    { versions: readonly number[]; metadata?: readonly LakeSnapshot[] }
  >()

  remember(tableId: string, versions: readonly number[], metadata?: readonly LakeSnapshot[]) {
    if (!versions.length) this.#snapshots.delete(tableId)
    else this.#snapshots.set(tableId, { versions, metadata })
  }

  snapshots(tableId: string) {
    return this.#snapshots.get(tableId)?.versions ?? []
  }

  snapshotInfo(tableId: string) {
    return this.#snapshots.get(tableId)?.metadata
  }

  constructor(doc: Notebook) {
    const byId = new Map(doc.cells.map((c) => [c.id, c]))
    for (const cell of doc.cells) {
      // Une table persistante porte sa propre identité. Sa version sera vérifiée
      // sur le serveur, sans la résoudre dans le registre éphémère de cet onglet.
      const keys = this.keys(cell).filter(
        (key) =>
          !cell.dependsOn.some((id) => {
            const input = byId.get(id)
            return input?.lakeId && key.startsWith(input.name + '@v')
          }),
      )
      if (keys.length) this.#detached.set(cell.id, new Set(keys))
    }
  }

  private keys(cell: Cell) {
    return versionedSources(cell).flatMap((t) => (t.revision ? [t.name + '@v' + t.revision] : []))
  }

  detached(cell: Cell) {
    const keys = this.#detached.get(cell.id)
    return !!keys && this.keys(cell).some((key) => keys.has(key))
  }

  requireAttached(cell: Cell) {
    if (this.detached(cell))
      throw new Error(
        'Cet historique a été effacé ou appartient à une autre session. Recalculez la source puis ouvrez « Versions des sources » pour choisir les données de cette session.',
      )
  }

  detachedVersion(cellId: string, name: string, revision: number) {
    return this.#detached.get(cellId)?.has(name + '@v' + revision) ?? false
  }

  inherit(cell: Cell, id: string) {
    const keys = this.#detached.get(cell.id)
    if (keys) this.#detached.set(id, new Set(keys))
  }

  reconnect(cell: Cell) {
    if (this.#detached.has(cell.id)) this.confirm(cell.id, this.keys(cell))
  }

  reconnectVersion(cellId: string, name: string, revision: number) {
    this.confirm(cellId, [name + '@v' + revision])
  }

  private confirm(cellId: string, versions: string[]) {
    const keys = this.#detached.get(cellId)
    if (!keys) return
    for (const key of versions) keys.delete(key)
    if (!keys.size) this.#detached.delete(cellId)
  }
}

export function rewriteTables(
  sql: string,
  refs: readonly SqlTable[],
  replace: (ref: SqlTable, index: number) => string | undefined,
) {
  let last = 0
  const parts: string[] = []
  refs.forEach((ref, index) => {
    const replacement = replace(ref, index)
    if (replacement === undefined) return
    parts.push(sql.slice(last, ref.from), replacement)
    last = ref.to
  })
  return parts.length ? parts.join('') + sql.slice(last) : sql
}

export function prepareSql(
  original: Cell,
  live: Cell,
  cells: ReadonlyMap<string, Cell>,
  registry: RevisionRegistry,
  history: SqlHistory,
  results: Record<string, Output> = {},
  active: ReadonlyMap<string, Cell> = cells,
) {
  const { views, leaves } = planViews(live, active, results)
  const write = live.view ? undefined : prepareWrite(live, cells, results)
  const scope = { versions: new Map<string, Revision>(), leaves, bytes: 2 }
  let definitions = ''
  let inputs: RevisionInput[] = []
  for (const view of views) {
    const plan = resolveVersions(cells.get(view.id)!, view, cells, registry, history, scope)
    definitions += defineView(view.name, plan.source)
    if (definitions.length > MAX_SOURCE)
      throw new Error('Définitions des vues trop longues (2 Mio maximum).')
    if (view.id === original.id) inputs = plan.inputs
  }
  let statement: string
  if (live.view) statement = previewView(live.name)
  else {
    const plan = resolveVersions(original, live, cells, registry, history, scope)
    inputs = plan.inputs
    statement = write
      ? snapshotSql(plan.source, write, !!results[write.target.id].emptySchema)
      : plan.source
  }
  let prelude = ''
  const values: Record<string, unknown> = {}
  function bindEmpty(name: string, schema: NonNullable<Revision['emptySchema']>) {
    if (original.engine !== 'duckdb')
      throw new Error('Sélectionnez DuckDB pour retrouver les colonnes d’une table vidée par DELETE.')
    prelude += emptyTableSql(name, schema)
    // Éviter que le moteur ne tente aussi de créer une table à partir de [].
    values[name] = null
  }
  for (const id of leaves) {
    const schema = results[id]?.emptySchema
    if (schema) bindEmpty(cells.get(id)!.name, schema)
  }
  for (const [name, version] of scope.versions) {
    if (version.emptySchema) bindEmpty(name, version.emptySchema)
    else values[name] = version.value
  }
  // Seul le moteur reçoit les entrées physiques. Le registre conserve les liens
  // directs du carnet (par exemple bilan -> vue -> fichier).
  const cell =
    prelude || definitions || statement !== live.source
      ? { ...live, dependsOn: leaves, source: prelude + definitions + statement }
      : live
  return { cell, inputs, values, write, allowPreview: !!live.view || (!write && canPreview(original)) }
}

function resolveVersions(
  original: Cell,
  live: Cell,
  cells: ReadonlyMap<string, Cell>,
  registry: RevisionRegistry,
  history: SqlHistory,
  scope: { versions: Map<string, Revision>; leaves: string[]; bytes: number },
) {
  const sources = versionedSources(original)
  const inputs: RevisionInput[] = []
  if (!sources.length) return { source: live.source, inputs }
  if (sources.length > 4096) throw new Error('La requête dépasse 4 096 références de table.')
  history.requireAttached(original)

  const allowed = new Map(original.dependsOn.map((id) => [cells.get(id)!.name, id]))
  const aliases = new Map<string, string>()
  const counts = new Map<string, Set<number | undefined>>()
  for (const { name, revision } of sources) {
    if (!counts.has(name)) counts.set(name, new Set())
    counts.get(name)!.add(revision)
  }

  // Une CTE peut masquer une table du même nom. Dans une requête WITH,
  // réserver un identifiant privé même pour une version unique.
  const withClause = /\bwith\b/i.test(original.source)
  const localNames: string[] = []
  const source = rewriteTables(original.source, sources, ({ name, revision }) => {
    if (revision === undefined) return
    if (!revision) throw new Error('Utilisez @v suivi d’un numéro entier à partir de 1.')
    const key = name + '@v' + revision
    if (aliases.has(key)) return aliases.get(key)
    const cellId = allowed.get(name)
    if (!cellId)
      throw new Error(
        'Liez « ' + name + ' » aux entrées de cette cellule SQL avant de choisir une version.',
      )
    const entry = registry.get(cellId, revision)
    if (entry?.view || cells.get(cellId)?.view)
      throw new Error('Une vue DuckDB ne conserve que son aperçu. Utilisez son nom sans @v.')
    const format = linkedLabel(cells.get(cellId)) ?? linkedLabel(entry)
    if (format)
      throw new Error(
        'Le registre conserve seulement un aperçu ' +
          format +
          '. Interrogez une version du résultat SQL du fichier.',
      )
    if (!entry?.available)
      throw new Error(
        'La version ' +
          revision +
          ' de « ' +
          name +
          ' » est indisponible dans cet onglet. Choisissez une autre version.',
      )
    if (!entry.tabular) throw new Error('« ' + key + ' » ne contient pas de tableau.')
    if (inputs.length + live.dependsOn.length >= 500)
      throw new Error('Limitez la requête à 500 entrées.')
    // Une seule version conserve son nom qualifié. Les jointures de versions
    // utilisent des tables temporaires distinctes et les alias SQL de l’auteur.
    const single = !withClause && counts.get(name)!.size === 1 && !live.dependsOn.includes(cellId)
    const occupied = scope.leaves.includes(cellId) || scope.versions.has(name)
    const alias = single && !occupied ? name : 'trame_v_' + crypto.randomUUID().replaceAll('-', '')
    scope.bytes += entry.bytes + alias.length + 4
    if (scope.bytes > MAX_INPUTS) throw new Error('Entrées trop volumineuses (8 Mio maximum).')
    scope.versions.set(alias, entry)
    inputs.push({ cellId, revision })
    // Deux vues peuvent lire des versions différentes avec le même nom qualifié
    // (ventes.prix). Un nom local à la requête évite de masquer la table courante.
    let quoted = '"' + alias + '"'
    if (single && occupied && (live.view || /^\s*select\b/i.test(live.source))) {
      localNames.push('"' + name + '" AS (SELECT * FROM ' + quoted + ')')
      quoted = '"' + name + '"'
    }
    aliases.set(key, quoted)
    return quoted
  })
  return { source: localNames.length ? 'WITH ' + localNames.join(', ') + '\n' + source : source, inputs }
}
