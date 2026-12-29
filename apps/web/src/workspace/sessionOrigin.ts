import type { Notebook } from '@trame/domain'
import { Session } from '@/lib/session'
import { restoredCopy, type DraftInfo, type LocalVersion } from '@/lib/versions'

type Origin = 'local' | 'file' | 'application' | 'untrustedCopy'

// Les deux indicateurs suivent la session, sans retenir de carnet après sa fermeture.
// Aucune propriété du document ne peut lui accorder la confiance.
export class SessionOrigin {
  private readonly untrusted = new WeakSet<Session>()
  private readonly applications = new WeakSet<Session>()

  create(doc: Notebook, origin: Origin) {
    const next = new Session({ ...doc, id: crypto.randomUUID() })
    if (origin !== 'local') this.untrusted.add(next)
    if (origin === 'application') this.applications.add(next)
    if (origin === 'file' || origin === 'application') next.markImported()
    return next
  }

  // Seul le résumé de la sauvegarde IndexedDB relie la copie à ses tables.
  // Le document ouvert reste indépendant et son code doit être autorisé à nouveau.
  restore(doc: Notebook, saved: LocalVersion | DraftInfo) {
    const copy = restoredCopy(doc)
    const next = new Session(copy, false, undefined, saved.notebookId)
    this.untrusted.add(next)
    if ('label' in saved) next.markSaved(copy, saved.id)
    return next
  }

  duplicate(book: Session) {
    const source = book.snapshot().doc
    return this.create(
      { ...source, title: (source.title + ' (copie)').slice(0, 256) },
      this.requiresTrust(book) ? 'untrustedCopy' : 'local',
    )
  }

  isApplication(book: Session) {
    return this.applications.has(book)
  }

  requiresTrust(book: Session) {
    return this.untrusted.has(book)
  }

  trust(book: Session) {
    this.untrusted.delete(book)
  }
}
