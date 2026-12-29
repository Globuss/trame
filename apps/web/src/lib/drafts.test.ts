import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseNotebook, serializeNotebook } from '@trame/domain'
import { Drafts, delay } from './drafts'
import { Session } from './session'
import { blank, makeCell } from './templates'
import { deleteDraft, listDrafts, readDraft, restoredCopy, writeDraft, type DraftInfo } from './versions'

function memory() {
  const rows = new Map<string, { info: DraftInfo; json: string }>()
  return {
    rows,
    writeDraft: vi.fn(async (info: DraftInfo, json: string) => {
      rows.set(info.id, { info, json })
    }),
    listDrafts: vi.fn(async () => [...rows.values()].map(({ info }) => info)),
    deleteDraft: vi.fn(async (info: DraftInfo) => {
      rows.delete(info.id)
    }),
  }
}

function setup(store = memory()) {
  const doc = blank('Test', [makeCell('python', 'code', 'print(42)')])
  const book = new Session(doc, false, {
    run: async () => ({ value: 'résultat privé', stdout: 'sortie privée' }),
    dispose: () => {},
  })
  const drafts = new Drafts(store)
  drafts.connect([book])
  return { doc, book, drafts, store }
}

describe('Brouillons à la demande', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('ne persiste rien avant consentement et exclut journal, résultats et état de session', async () => {
    const { drafts, book, store, doc } = setup()
    const other = new Session(blank())
    drafts.connect([book, other])
    book.dispatch({ type: 'rename', title: 'Choisi' })
    await drafts.verify()
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.writeDraft).not.toHaveBeenCalled()
    expect(store.listDrafts).not.toHaveBeenCalled()
    expect(() => drafts.enable(doc)).toThrow()
    const current = book.snapshot().doc
    await book.run()
    book.logAction('journal privé')
    Object.assign(current, { key: 'clé privée' })
    drafts.enable(current)
    expect(drafts.isSaved(current)).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(drafts.isSaved(current)).toBe(true)
    expect(book.snapshot().localVersion).toBeUndefined()
    expect(book.snapshot().dirty).toBe(true)
    other.dispatch({ type: 'rename', title: 'Autre carnet' })
    book.markSaved(current, 'manuelle')
    await book.run()
    await vi.advanceTimersByTimeAsync(delay)
    expect(book.snapshot().localVersion).toBe('manuelle')
    expect(store.writeDraft).toHaveBeenCalledTimes(1)
    const [[info, json]] = store.writeDraft.mock.calls
    expect(info.notebookId).toBe(book.localNotebookId)
    expect(json).not.toContain(book.localNotebookId)
    expect(JSON.stringify({ info, json })).not.toContain('privé')
    expect(json).toBe(serializeNotebook(current))
    expect(drafts.status(other.snapshot().doc)).toBeUndefined()
  })

  it('groupe les saisies, garde le dernier état après changement de carnet et peut anticiper la pause', async () => {
    const { drafts, book, store, doc } = setup()
    drafts.enable(doc)
    await vi.advanceTimersByTimeAsync(0)
    book.dispatch({ type: 'rename', title: 'Saisie' })
    await vi.advanceTimersByTimeAsync(delay - 1)
    book.dispatch({ type: 'rename', title: 'Saisie terminée' })
    const latest = book.snapshot().doc
    drafts.connect([new Session(blank()), book])
    await vi.advanceTimersByTimeAsync(delay - 1)
    expect(store.writeDraft).toHaveBeenCalledTimes(1)
    expect(drafts.status(latest)?.phase).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(store.writeDraft).toHaveBeenCalledTimes(2)
    expect(drafts.isSaved(doc)).toBe(false)
    expect(drafts.isSaved(latest)).toBe(true)
    const [row] = store.rows.values()
    expect(row.info.revision).toBe(2)
    expect(parseNotebook(row.json)).toEqual(latest)
    book.undo()
    drafts.flush()
    expect(store.writeDraft).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.writeDraft).toHaveBeenCalledTimes(3)
    expect(drafts.isSaved(book.snapshot().doc)).toBe(true)
  })

  it('sérialise les écritures et attend la confirmation de la dernière modification', async () => {
    const { drafts, book, store, doc } = setup()
    let finish!: () => void
    store.writeDraft.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
    drafts.enable(doc)
    book.dispatch({ type: 'rename', title: 'Nouvelle saisie' })
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.writeDraft).toHaveBeenCalledTimes(1)
    finish()
    await Promise.resolve()
    expect(drafts.isSaved(book.snapshot().doc)).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(store.writeDraft.mock.calls.map(([info]) => info.revision)).toEqual([1, 2])
    expect(drafts.isSaved(book.snapshot().doc)).toBe(true)
  })

  it('laisse la dernière copie intacte en cas de quota et permet de réessayer', async () => {
    const { drafts, book, store, doc } = setup()
    drafts.enable(doc)
    await vi.advanceTimersByTimeAsync(0)
    store.writeDraft.mockRejectedValueOnce(new Error('quota'))
    book.dispatch({ type: 'rename', title: 'Suite' })
    await vi.advanceTimersByTimeAsync(delay)
    const current = book.snapshot().doc
    expect(drafts.status(current)?.phase).toBe('error')
    expect(drafts.isSaved(current)).toBe(false)
    expect((await store.listDrafts())[0].title).toBe(doc.title)
    drafts.retry(current)
    await vi.advanceTimersByTimeAsync(0)
    expect(drafts.isSaved(current)).toBe(true)
    expect((await store.listDrafts())[0].revision).toBe(2)
  })

  it('arrête les écritures différées à la désactivation ou au retrait du carnet', async () => {
    const { drafts, book, store, doc } = setup()
    drafts.enable(doc)
    await vi.advanceTimersByTimeAsync(0)
    book.dispatch({ type: 'rename', title: 'Modification' })
    drafts.disable(book.snapshot().doc)
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.writeDraft).toHaveBeenCalledTimes(1)
    drafts.enable(book.snapshot().doc)
    book.dispatch({ type: 'rename', title: 'Suite' })
    drafts.connect([])
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.writeDraft).toHaveBeenCalledTimes(2)
    expect(store.rows.size).toBe(2)
    expect(drafts.status(book.snapshot().doc)).toBeUndefined()
  })

  it('isole deux onglets et la reprise, puis annule une sauvegarde après suppression distante', async () => {
    const { drafts, book, store, doc } = setup()
    const other = new Drafts(store)
    const copy = new Session(structuredClone(doc))
    other.connect([copy])
    other.broadcast = (deleted) => drafts.refresh(deleted)
    drafts.enable(doc)
    other.enable(copy.snapshot().doc)
    await vi.advanceTimersByTimeAsync(0)
    expect(store.rows.size).toBe(2)
    const id = drafts.status(doc)!.id
    const { info, json } = store.rows.get(id)!
    const recovered = new Session(restoredCopy(parseNotebook(json)))
    drafts.connect([book, recovered])
    expect(drafts.status(recovered.snapshot().doc)).toBeUndefined()
    expect(recovered.snapshot().doc.cells).toEqual(doc.cells)
    expect(recovered.snapshot().results).toEqual({})
    book.dispatch({ type: 'rename', title: 'En attente' })
    await other.remove(info)
    await vi.advanceTimersByTimeAsync(delay)
    expect(store.rows.has(id)).toBe(false)
    expect(drafts.status(book.snapshot().doc)).toBeUndefined()
    expect(other.isSaved(copy.snapshot().doc)).toBe(true)
    store.rows.clear()
    await other.verify()
    expect(other.isSaved(copy.snapshot().doc)).toBe(false)
  })
})

describe('Transactions des brouillons IndexedDB', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ne crée pas de base en ouvrant la liste vide', async () => {
    const open = vi.fn()
    vi.stubGlobal('indexedDB', { databases: async () => [], open })
    expect(await listDrafts()).toEqual([])
    expect(open).not.toHaveBeenCalled()
  })

  it('annule une écriture tardive après suppression et refuse de lire ou effacer une révision plus récente', async () => {
    const info: DraftInfo = {
      id: 'clé',
      notebookId: 'carnet',
      revision: 2,
      count: 0,
      title: 'Document',
      savedAt: new Date().toISOString(),
    }
    // Simule seulement la requête de lecture conditionnelle et la fin de transaction.
    let existing: DraftInfo | undefined
    const abort = vi.fn()
    const transaction = () => {
      let cancelled = false
      const request = { result: existing, onsuccess: () => {} }
      const tx = {
        objectStore: () => ({ get: () => request, delete: () => ({}), put: () => ({}) }),
        abort: () => {
          cancelled = true
          abort()
          tx.onabort()
        },
        onabort: () => {},
        oncomplete: () => {},
      }
      queueMicrotask(() => {
        request.onsuccess()
        if (!cancelled) tx.oncomplete()
      })
      return tx
    }
    vi.stubGlobal('indexedDB', {
      open: () => {
        const request = { result: { transaction, close: vi.fn() }, onsuccess: () => {} }
        queueMicrotask(() => request.onsuccess())
        return request
      },
    })
    await expect(writeDraft(info, '{}')).rejects.toThrow()
    existing = { ...info, revision: 3 }
    await expect(deleteDraft(info)).rejects.toThrow()
    await expect(readDraft(info)).rejects.toThrow()
    expect(abort).toHaveBeenCalledTimes(3)
    existing = { ...info, revision: 1 }
    await expect(writeDraft(info, '{}')).resolves.toBeUndefined()
    expect(abort).toHaveBeenCalledTimes(3)
  })
})
