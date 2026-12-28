import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { asError } from '@/lib/session'
import { schemaChanges } from '@/lib/sql-query'
import { freshName, makeCell } from '@/lib/templates'
import { emptyNote, isJsonTable } from './cellPlans'
import { failed } from './errors'
import { readImport, acceptedFiles, pastedFile, insertTables, type UploadTarget } from './fileImport'
import { ImportClient } from '@/imports/client'
import type { ImportedTable } from '@/imports/contract'
import type { Workspace } from './useWorkspace'
import type { Navigation } from './useNavigation'

export type FileImport = ReturnType<typeof useFileImport>

export function useFileImport(
  { session, state: { doc }, openImported }: Pick<Workspace, 'session' | 'state' | 'openImported'>,
  { jump, setOverlay, close, overlay }: Pick<Navigation, 'jump' | 'setOverlay' | 'close' | 'overlay'>,
) {
  const active = useRef<ImportClient | undefined>(undefined)
  const [importError, setImportError] = useState('')
  const dialogOpen = useRef(false)
  useLayoutEffect(() => {
    dialogOpen.current = overlay === 'import'
  }, [overlay])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<UploadTarget>({ index: 0 })
  const previous = doc.cells.find((cell) => cell.id === target.replace)
  const request = useRef(0)
  function cancelImport() {
    request.current++
    active.current?.dispose()
    active.current = undefined
    setBusy(false)
    close()
  }

  // Une lecture qui se termine après un changement de carnet ne doit pas
  // proposer les feuilles du classeur au nouveau carnet.
  useLayoutEffect(() => {
    setBusy(false)
    return () => {
      request.current++
      active.current?.dispose()
      active.current = undefined
    }
  }, [session])

  const collection = typeof overlay === 'object' && 'collection' in overlay ? overlay.reader : undefined
  useLayoutEffect(
    () => () => {
      if (collection && active.current === collection) {
        active.current.dispose()
        active.current = undefined
      }
    },
    [collection],
  )

  function askImport(destination: UploadTarget = { index: doc.cells.length }) {
    setImportError('')
    setTarget(destination)
    setOverlay('import')
  }
  function chooseFile() {
    if (!input.current) return
    input.current.accept = acceptedFiles(previous)
    input.current.click()
  }

  function loadTables(tables: ImportedTable[], destination: UploadTarget, confirmed = false) {
    const currentDoc = session.snapshot().doc
    const previous = currentDoc.cells.find((c) => c.id === destination.replace)
    let ids: string[]
    if (previous?.type === 'data') {
      const [table] = tables
      if (tables.length !== 1 || previous.parquet)
        throw new Error('Choisissez un seul tableau pour ce remplacement.')
      if (
        !confirmed &&
        currentDoc.cells.some((c) => c.dependsOn.includes(previous.id)) &&
        isJsonTable(previous.source)
      ) {
        const changes = schemaChanges(JSON.parse(previous.source), JSON.parse(table.source))
        if (changes.length) {
          const details = changes.slice(0, 4).join(', ') + (changes.length > 4 ? '…' : '.')
          setOverlay({
            title: 'Les colonnes ont changé',
            description:
              'Les calculs liés à « ' +
              previous.name +
              ' » peuvent échouer ou donner un autre résultat. ' +
              details,
            confirm: 'Remplacer quand même',
            action: () => loadTables(tables, destination, true),
          })
          return
        }
      }
      session.dispatch({ type: 'update', id: previous.id, patch: { source: table.source } })
      ids = [previous.id]
    } else {
      const command = insertTables(currentDoc, destination, tables)
      session.dispatch(command)
      ids = command.cells.map((c) => c.id)
    }
    const count = tables[0].count
    toast.success(
      ids.length > 1
        ? ids.length + ' tableaux importés'
        : count === 1
          ? '1 ligne importée'
          : count.toLocaleString('fr-FR') + ' lignes importées',
    )
    jump(ids[0])
    close()
    // Les données ne déclenchent aucun code. Rendre la main entre les grandes feuilles.
    void (async () => {
      const doc = session.snapshot().doc
      for (const id of ids) {
        if (session.snapshot().doc !== doc || session.snapshot().running) break
        await session.run(id)
        if (ids.length > 1) await new Promise((resolve) => setTimeout(resolve, 0))
      }
    })().catch(failed)
  }

  async function withImport(task: (ticket: number) => Promise<void>) {
    const ticket = ++request.current
    setImportError('')
    setBusy(true)
    try {
      await task(ticket)
    } catch (e) {
      if (request.current !== ticket) return
      if (dialogOpen.current) setImportError(asError(e))
      else failed(e)
    } finally {
      if (request.current === ticket) setBusy(false)
    }
  }

  function importFile(file: File, destination = target) {
    return withImport(async (ticket) => {
      active.current?.dispose()
      const reader = new ImportClient()
      active.current = reader
      const result = await readImport(file, doc, destination, reader).catch((error) => {
        reader.dispose()
        throw error
      })
      if (request.current !== ticket) return
      if (result.kind === 'collection') {
        setOverlay({
          collection: result,
          reader,
          target: destination,
          replace: doc.cells.some((c) => c.id === destination.replace && c.type === 'data'),
        })
        return
      }
      reader.dispose()
      active.current = undefined
      if (result.kind === 'image') {
        const current = session.snapshot().doc
        const note = destination.replace
          ? current.cells.find((c) => c.id === destination.replace)
          : emptyNote(current)
        if (destination.replace && (!note || note.source || note.type !== 'markdown'))
          throw new Error('La destination a changé. Relancez l’import.')
        const cell = {
          ...makeCell('markdown', note?.name ?? freshName(current, 'image'), result.note.source),
          images: result.note.images,
        }
        session.dispatch({
          type: 'importCells',
          cells: [cell],
          index: note ? current.cells.indexOf(note) : Math.min(destination.index, current.cells.length),
          replaceNote: note && { id: note.id, source: '' },
        })
        jump(cell.id)
        close()
        toast.success('Image ajoutée à la note.')
        return
      }
      if (result.kind === 'parquet') {
        const { cell, index } = result
        const { environment } = session.snapshot()
        async function attach(active: number) {
          if (!(await session.attachParquet(cell, file, index)) || request.current !== active) return
          if (!environment) close()
          jump(cell.id)
          toast.success('Fichier Parquet lié à cet onglet. Seul un aperçu est affiché.')
        }
        if (!environment) return attach(ticket)

        const size = file.size / (1024 * 1024)
        const volume =
          size < 0.01 ? 'moins de 0,01' : size.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
        setOverlay({
          title: 'Envoyer le fichier Parquet au serveur local ?',
          description:
            'Pour afficher un aperçu avec le profil Podman « ' +
            environment.label +
            ' », Trame enverra une copie temporaire du fichier complet (' +
            volume +
            ' Mio). Chaque nouvelle lecture avec Podman renverra le fichier complet.',
          confirm: 'Envoyer et lier',
          action: () => {
            // Un nouvel import ou un changement de session invalide cette confirmation.
            if (request.current !== ticket) return
            const current = session.snapshot()
            if (current.environment !== environment || current.doc !== doc) {
              toast.error('Le carnet ou son environnement a changé. Relancez l’import.')
              return
            }
            void withImport(attach)
          },
        })
        return
      }
      if (result.kind === 'notebook') {
        const { application, warnings } = result
        openImported(result.doc, application)
        if (warnings.length)
          setOverlay({
            title: 'Carnet Jupyter importé',
            description: warnings.join(' '),
            confirm: 'Compris',
            action: close,
          })
        else if (application) toast.success('Application ouverte. Aucun calcul lancé.')
        else
          toast.success(
            /\.ipynb$/i.test(file.name)
              ? 'Carnet Jupyter ouvert sans exécuter son code.'
              : 'Carnet ouvert sans exécuter son code.',
          )
        return
      }
      loadTables(result.tables, destination)
    })
  }

  function paste(text: string, destination = target) {
    void importFile(pastedFile(text), destination)
  }

  function uploadCell(index: number, id: string, text?: string) {
    if (text !== undefined) return paste(text, { index, replace: id, pastedSource: text })
    const current = session.snapshot().doc.cells.find((cell) => cell.id === id)
    askImport(
      current?.type === 'markdown' && !current.disabled && !current.source
        ? { index, replace: id }
        : { index: index + 1 },
    )
  }

  return {
    input,
    busy,
    importError,
    setImportError,
    previous,
    chooseFile,
    askImport,
    importFile,
    paste,
    uploadCell,
    cancelImport,
    loadTables,
  }
}
