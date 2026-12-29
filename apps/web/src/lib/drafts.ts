import { serializeNotebook, type Notebook } from '@trame/domain'
import type { Session } from './session'
import { deleteDraft, listDrafts, writeDraft, type DraftInfo } from './versions'

type Book = Pick<Session, 'subscribe' | 'snapshot' | 'localNotebookId'>
type Phase = 'pending' | 'saving' | 'saved' | 'error'
interface Slot {
  id: string
  book: Book
  stop: () => void
  doc: Notebook
  saved?: DraftInfo
  phase: Phase
  writing: boolean
  timer?: ReturnType<typeof setTimeout>
}

export const delay = 800

// Seule une activation explicite crée un abonnement. Ni le carnet ni le
// stockage persistant ne portent une préférence d'enregistrement automatique.
export class Drafts {
  private books: readonly Book[] = []
  private slots = new Map<string, Slot>()
  private listeners = new Set<() => void>()
  private version = 0
  private catalogVersion = 0
  broadcast?: (deleted?: string) => void
  alert?: (message: string) => void

  constructor(private store = { writeDraft, listDrafts, deleteDraft }) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  snapshot = () => this.version
  catalog = () => this.catalogVersion

  private notify(catalog = false) {
    if (catalog) this.catalogVersion++
    this.version++
    this.listeners.forEach((listener) => listener())
  }

  connect(books: readonly Book[]) {
    this.books = books
    for (const slot of this.slots.values()) {
      if (!books.includes(slot.book)) this.disable(slot.doc)
    }
  }

  status(doc: Notebook) {
    const slot = this.slots.get(doc.id)
    if (!slot) return
    return {
      id: slot.id,
      saved: slot.saved,
      phase: slot.doc === doc ? slot.phase : ('pending' as const),
    }
  }

  isSaved(doc: Notebook) {
    return this.status(doc)?.phase === 'saved'
  }

  enable(doc: Notebook) {
    const book = this.books.find((item) => item.snapshot().doc === doc)
    if (!book || this.slots.has(doc.id)) throw new Error('Le carnet a changé.')
    const slot: Slot = {
      id: crypto.randomUUID(),
      book,
      doc,
      phase: 'pending',
      writing: false,
      stop: book.subscribe(() => {
        const next = book.snapshot().doc
        if (next === slot.doc) return
        slot.doc = next
        slot.phase = 'pending'
        clearTimeout(slot.timer)
        slot.timer = setTimeout(() => this.save(slot), delay)
        this.notify()
      }),
    }
    this.slots.set(doc.id, slot)
    void this.save(slot)
  }

  disable(doc: Notebook) {
    const slot = this.slots.get(doc.id)
    if (!slot) return
    slot.stop()
    clearTimeout(slot.timer)
    this.slots.delete(doc.id)
    this.notify()
  }

  retry(doc: Notebook) {
    const slot = this.slots.get(doc.id)
    if (slot?.phase === 'error') void this.save(slot)
  }

  flush() {
    for (const slot of this.slots.values()) {
      if (slot.phase === 'pending') void this.save(slot)
    }
  }

  private async save(slot: Slot) {
    clearTimeout(slot.timer)
    slot.timer = undefined
    const doc = slot.doc
    if (slot.writing || this.slots.get(doc.id) !== slot) return
    slot.writing = true
    slot.phase = 'saving'
    this.notify()
    const info: DraftInfo = {
      id: slot.id,
      notebookId: slot.book.localNotebookId,
      title: doc.title,
      count: doc.cells.length,
      savedAt: new Date().toISOString(),
      revision: (slot.saved?.revision ?? 0) + 1,
    }
    let success = false
    try {
      await this.store.writeDraft(info, serializeNotebook(doc))
      slot.saved = info
      success = true
    } catch {
      if (this.slots.get(doc.id) === slot && slot.doc === doc)
        this.alert?.('Échec du brouillon local. Réessayez ou exportez le carnet.')
    }
    slot.writing = false
    if (this.slots.get(doc.id) === slot) {
      if (slot.doc === doc) {
        clearTimeout(slot.timer)
        slot.phase = success ? 'saved' : 'error'
      } else if (!slot.timer) {
        // La pause a expiré pendant l’écriture précédente. Une seule écriture à la fois.
        void this.save(slot)
      }
    }
    this.notify(success)
    if (success) this.broadcast?.()
  }

  async remove(info: DraftInfo) {
    await this.store.deleteDraft(info)
    this.refresh(info.id, false)
    this.broadcast?.(info.id)
  }

  refresh(deleted?: string, remote = true) {
    if (deleted) {
      for (const slot of this.slots.values()) {
        if (slot.id !== deleted) continue
        this.disable(slot.doc)
        if (remote)
          this.alert?.(
            'Un brouillon a été supprimé ailleurs. Son enregistrement automatique est arrêté.',
          )
      }
    }
    this.notify(true)
  }

  // Au retour dans l’onglet, détecter aussi une suppression sans BroadcastChannel.
  async verify() {
    const saved = [...this.slots.values()].filter((slot) => slot.saved)
    if (!saved.length) return
    try {
      const rows = await this.store.listDrafts()
      const ids = new Set(rows.map((item) => item.id))
      for (const slot of saved) {
        if (!ids.has(slot.id)) this.refresh(slot.id)
      }
    } catch {
      for (const slot of saved) {
        if (slot.phase === 'saved') slot.phase = 'error'
      }
      this.notify()
    }
  }
}
