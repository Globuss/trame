import { useMemo, useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { Cell, Notebook } from '@trame/domain'
import { useDrafts } from '@/features/Versions'
import { readable } from '@/features/labels'
import { blank, businessExamples, examples, makeCell } from '@/lib/templates'
import { executionBlocks } from '@/lib/executionPlan'
import { lake } from '@/lake/storage'
import { Session } from '@/lib/session'
import type { DraftInfo, LocalVersion } from '@/lib/versions'
import type { Navigation } from './useNavigation'
import { ProfileRequired } from '@/runners/application/capabilities'
import { useCalculationFeedback } from './useCalculationFeedback'
import { SessionOrigin } from './sessionOrigin'

const exampleCovers = ['iris', 'blue', 'green', 'orange', 'rose'] as const

export type Workspace = ReturnType<typeof useWorkspace>

export function useWorkspace(navigation: Navigation) {
  const { jump, setOverlay } = navigation
  const [books, setBooks] = useState(() =>
    examples().map(
      (doc, i) => new Session({ ...doc, cover: exampleCovers[i % exampleCovers.length] }, true),
    ),
  )
  // Le classement des démos suit leur session, même après renommage. Les copies restent des carnets.
  const [technical] = useState(() => new WeakSet(books.slice(businessExamples.length)))
  const groups = useMemo(
    () => ({
      notebooks: books.filter((book) => !technical.has(book)),
      technical: books.filter((book) => technical.has(book)),
    }),
    [books, technical],
  )
  useEffect(() => {
    const stops = books.map((book) =>
      lake.watch(book.localNotebookId, (id, correction) => {
        if (id) book.lostVersionedTable(id, correction)
        else
          for (const cell of book.snapshot().doc.cells) if (cell.lakeId) book.lostVersionedTable(cell.id)
      }),
    )
    return () => {
      for (const stop of stops) stop()
    }
  }, [books])
  const drafts = useDrafts(books)
  const [session, select] = useState(books[0])
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const { doc } = state
  const reportFailure = useCalculationFeedback(state.results, jump)
  const blocks = useMemo(() => executionBlocks(doc), [doc])
  const canRun = doc.cells.some((c) => c.type !== 'markdown' && !blocks.has(c.id))
  const missing = doc.cells.filter(
    (c) => c.type === 'data' && !c.disabled && !c.source.trim() && !c.lakeId && !session.hasFile(c.id),
  )
  const [origin] = useState(() => new SessionOrigin())

  function change(next: Session) {
    if (next !== session) session.release()
    select(next)
    navigation.reset(origin.isApplication(next))
  }

  function open(next: Session) {
    setBooks((previous) => [next, ...previous])
    change(next)
  }

  function createNotebook() {
    const titles = new Set(books.map((book) => book.snapshot().doc.title))
    let title = 'Sans titre'
    for (let i = 2; titles.has(title); i++) title = 'Sans titre ' + i
    const start = makeCell('markdown', 'note', '')
    open(origin.create(blank(title, [start]), 'local'))
    navigation.setFocus(start.id)
    navigation.setRenaming(true)
  }

  function duplicateNotebook(book: Session) {
    open(origin.duplicate(book))
  }

  function openImported(doc: Notebook, application = false) {
    open(origin.create(doc, application ? 'application' : 'file'))
  }

  function openCopy(doc: Notebook) {
    open(origin.create(doc, 'untrustedCopy'))
  }

  function restoreLocal(doc: Notebook, saved: LocalVersion | DraftInfo) {
    open(origin.restore(doc, saved))
  }

  function insert(cell: Cell, index: number) {
    session.dispatch({ type: 'insert', cell, index })
    navigation.editCell(cell.id)
  }

  function run(id?: string, refresh = false) {
    const cause = id && blocks.get(id)
    if (cause) {
      toast.info('La cellule « ' + cause.name + ' » est désactivée.', {
        action: { label: 'Voir la cellule', onClick: () => jump(cause.id) },
      })
      return
    }
    if (id && refresh) {
      const result = session.snapshot().results[id]
      if (result?.revision && !result.stale && !session.refreshPlan(id).length) {
        toast.info('Les calculs liés actifs sont à jour.')
        return
      }
    }
    if (!id && !canRun) {
      toast.info('Aucune cellule active à exécuter.')
      return
    }
    if (!id && missing.length) {
      jump(missing[0].id)
      toast.error(
        navigation.appMode
          ? 'Chargez le fichier « ' + readable(missing[0].name) + ' » pour actualiser les résultats.'
          : 'Chargez les données de « ' + missing[0].name + ' » avant de lancer tous les calculs.',
      )
      return
    }
    const go = () => {
      origin.trust(session)
      const execution = refresh
        ? id
          ? session.refreshDependents(id)
          : session.refresh()
        : session.run(id)
      execution.catch((error) => {
        if (error instanceof ProfileRequired) {
          setOverlay({ execute: new Set(error.ids), target: id, refresh })
          return
        }
        reportFailure(error)
      })
    }
    if (origin.requiresTrust(session)) {
      setOverlay({
        title: 'Autoriser les calculs de ce carnet ?',
        description:
          'Les calculs peuvent lire les données que vous fournissez. Trame ne peut pas bloquer toutes les actions d’un carnet malveillant. En cas de doute sur son origine, annulez et contactez la personne qui vous l’a envoyé.',
        confirm: 'Je fais confiance à ce carnet',
        action: go,
      })
    } else go()
  }
  function askDelete(s: Session) {
    const title = s.snapshot().doc.title
    setOverlay({
      title: 'Supprimer « ' + title + ' » ?',
      description:
        'Le carnet et ses résultats seront retirés de la session. Les brouillons, les sauvegardes et les fichiers déjà exportés resteront disponibles.',
      confirm: 'Supprimer',
      danger: true,
      action: () => {
        if (s !== session) s.release()
        const list = books.filter((b) => b !== s)
        if (!list.length) list.push(new Session(blank()))
        setBooks(list)
        if (s === session) change(list[0])
      },
    })
  }
  function askClear() {
    setOverlay({
      title: 'Effacer les résultats ?',
      description:
        'Les résultats, leurs versions, le journal et les actions annulables seront effacés. Les fichiers liés seront détachés. Les données intégrées resteront dans le carnet.',
      confirm: 'Effacer',
      action: () => session.clear(),
    })
  }

  useEffect(() => {
    // Le titre privé ne doit pas figurer dans l’historique du navigateur.
    document.title = state.example ? doc.title + ' (Trame)' : 'Carnet privé (Trame)'
  }, [state.example, doc.title])

  useEffect(() => {
    if (!state.environment) return
    // Une page mise en cache pour le bouton Retour conserve sa session.
    const release = (event: PageTransitionEvent) => {
      if (!event.persisted) session.release()
    }
    window.addEventListener('pagehide', release)
    return () => window.removeEventListener('pagehide', release)
  }, [session, state.environment])

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      const unsaved = books.some((book) => {
        const { dirty, localVersion, doc } = book.snapshot()
        return dirty && !localVersion && !drafts.isSaved(doc)
      })
      if (unsaved) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [books, drafts])

  return {
    books,
    groups,
    drafts,
    session,
    state,
    missing,
    blocks,
    canRun,
    untrusted: origin.requiresTrust(session),
    change,
    createNotebook,
    duplicateNotebook,
    openImported,
    openCopy,
    restoreLocal,
    askDelete,
    askClear,
    insert,
    run,
  }
}
