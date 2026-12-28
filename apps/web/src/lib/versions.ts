import { parseNotebook, serializeNotebook, type Notebook } from '@trame/domain'
import { types } from './templates'

export interface LocalVersion {
  id: string
  notebookId: string
  title: string
  label: string
  savedAt: string
  count: number
}

const database = 'trame-versions'
const stores = ['summaries', 'documents']

// Lister les versions ne doit ni créer une base vide ni charger tous les carnets.
async function open(create: boolean): Promise<IDBDatabase | undefined> {
  if (!create && indexedDB.databases) {
    const databases = await indexedDB.databases()
    if (!databases.some((db) => db.name === database)) return
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => {
      if (!create) {
        request.transaction?.abort()
        resolve(undefined)
        return
      }
      for (const name of stores) request.result.createObjectStore(name)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transaction<T>(
  action: 'list' | 'save' | 'open' | 'delete',
  run: (tx: IDBTransaction) => IDBRequest<T>,
): Promise<T | undefined> {
  const db = await open(action === 'save')
  if (!db) return
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(
        stores,
        action === 'save' || action === 'delete' ? 'readwrite' : 'readonly',
      )
      const request = run(tx)
      tx.oncomplete = () => resolve(request.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function listVersions(): Promise<LocalVersion[]> {
  const rows = await transaction<LocalVersion[]>('list', (tx) => tx.objectStore('summaries').getAll())
  return (rows ?? []).sort((a, b) => b.savedAt.localeCompare(a.savedAt))
}

export async function saveVersion(doc: Notebook, label: string): Promise<LocalVersion> {
  const json = serializeNotebook(doc)
  const version: LocalVersion = {
    id: crypto.randomUUID(),
    notebookId: doc.id,
    title: doc.title,
    label: label.trim().slice(0, 80),
    savedAt: new Date().toISOString(),
    count: doc.cells.length,
  }
  await transaction('save', (tx) => {
    tx.objectStore('documents').add(json, version.id)
    return tx.objectStore('summaries').add(version, version.id)
  })
  return version
}

export async function readVersion(id: string): Promise<Notebook> {
  const json = await transaction<string>('open', (tx) => tx.objectStore('documents').get(id))
  if (!json) throw new Error('Cette version ne figure plus dans ce navigateur.')
  return parseNotebook(json)
}

export async function deleteVersion(id: string) {
  await transaction('delete', (tx) => {
    tx.objectStore('documents').delete(id)
    return tx.objectStore('summaries').delete(id)
  })
}

export function restoredCopy(saved: Notebook): Notebook {
  return {
    ...parseNotebook(serializeNotebook(saved)),
    id: crypto.randomUUID(),
    title: ('Copie · ' + saved.title).slice(0, 256),
    updatedAt: new Date().toISOString(),
  }
}

export interface Difference {
  cell: string
  change: string
  before?: string
  after?: string
}

// Un extrait autour du premier écart garde les gros tableaux lisibles sur un petit écran.
function excerpt(source: string, offset: number) {
  const start = Math.max(0, offset - 30)
  const end = offset + 90
  return (start ? '…' : '') + source.slice(start, end) + (end < source.length ? '…' : '')
}

export function compareVersions(saved: Notebook, current: Notebook): Difference[] {
  const differences: Difference[] = []
  if (saved.title !== current.title) {
    differences.push({ cell: 'Titre', change: 'Renommé', before: saved.title, after: current.title })
  }
  const old = new Map(saved.cells.map((cell) => [cell.id, cell]))
  const next = new Map(current.cells.map((cell) => [cell.id, cell]))
  const previousOrder = saved.cells.filter((c) => next.has(c.id)).map((c) => c.id)
  const currentOrder = current.cells.filter((c) => old.has(c.id)).map((c) => c.id)
  for (const cell of saved.cells) {
    if (!next.has(cell.id))
      differences.push({ cell: cell.name, change: 'Supprimée', before: excerpt(cell.source, 0) })
  }
  for (const cell of current.cells) {
    const before = old.get(cell.id)
    const name = cell.name
    if (!before) {
      differences.push({ cell: name, change: 'Ajoutée', after: excerpt(cell.source, 0) })
      continue
    }
    if (before.name !== name)
      differences.push({ cell: name, change: 'Renommée', before: before.name, after: name })
    if (before.type !== cell.type)
      differences.push({
        cell: name,
        change: 'Type',
        before: types[before.type],
        after: types[cell.type],
      })
    if (
      before.type === 'sql' &&
      cell.type === 'sql' &&
      (before.engine ?? 'sqlite') !== (cell.engine ?? 'sqlite')
    )
      differences.push({
        cell: name,
        change: 'Moteur SQL',
        before: before.engine ?? 'sqlite',
        after: cell.engine ?? 'sqlite',
      })
    if (!!before.parquet !== !!cell.parquet)
      differences.push({
        cell: name,
        change: 'Source',
        before: before.parquet ? 'Parquet' : 'Intégrée',
        after: cell.parquet ? 'Parquet' : 'Intégrée',
      })
    if (previousOrder.indexOf(cell.id) !== currentOrder.indexOf(cell.id)) {
      differences.push({
        cell: name,
        change: 'Déplacée',
        before: 'Position ' + (saved.cells.indexOf(before) + 1),
        after: 'Position ' + (current.cells.indexOf(cell) + 1),
      })
    }
    if (before.dependsOn.join(',') !== cell.dependsOn.join(',')) {
      differences.push({
        cell: name,
        change: 'Entrées',
        before: before.dependsOn.map((id) => old.get(id)?.name).join(', ') || 'Aucune',
        after: cell.dependsOn.map((id) => next.get(id)?.name).join(', ') || 'Aucune',
      })
    }
    if (JSON.stringify(before.bindings) !== JSON.stringify(cell.bindings)) {
      const describe = (bindings: typeof cell.bindings, cells: typeof old) =>
        bindings?.map((b) => b.alias + ' ← ' + cells.get(b.cellId)?.name + '.' + b.name).join(', ') ||
        'Aucune'
      differences.push({
        cell: name,
        change: 'Entrées',
        before: describe(before.bindings, old),
        after: describe(cell.bindings, next),
      })
    }
    if (before.source !== cell.source) {
      let offset = 0
      while (before.source[offset] === cell.source[offset]) offset++
      differences.push({
        cell: name,
        change: 'Contenu modifié',
        before: excerpt(before.source, offset),
        after: excerpt(cell.source, offset),
      })
    }
  }
  return differences
}
