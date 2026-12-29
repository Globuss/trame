import { linkedFormat, linkedLabel } from '@trame/domain'
import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { asError } from '@/lib/session'
import { schemaChanges } from '@/lib/sql-query'
import { isJsonTable, planInsertion } from './cellPlans'
import { useSourceRefresh } from './useSourceRefresh'
import { failed } from './errors'
import {
  readImport,
  acceptedFiles,
  pastedFile,
  insertNote,
  insertTables,
  type UploadTarget,
} from './fileImport'
import { ImportClient } from '@/imports/client'
import type { ImportedTable } from '@/imports/contract'
import type { Workspace } from './useWorkspace'
import type { Navigation } from './useNavigation'

export type FileImport = ReturnType<typeof useFileImport>

export function useFileImport(
  workspace: Pick<Workspace, 'session' | 'state' | 'openImported' | 'run' | 'insert'>,
  {
    jump,
    setOverlay,
    close,
    overlay,
    appMode,
  }: Pick<Navigation, 'jump' | 'setOverlay' | 'close' | 'overlay' | 'appMode'>,
) {
  const {
    session,
    state: { doc },
    openImported,
  } = workspace
  const offerRefresh = useSourceRefresh(workspace)
  const active = useRef<ImportClient | undefined>(undefined)
  const [importError, setImportError] = useState('')
  const dialogOpen = useRef(false)
  useLayoutEffect(() => {
    dialogOpen.current = overlay === 'import'
  }, [overlay])
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const linkSelection = useRef(false)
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
  function chooseFile(link = false) {
    if (!input.current) return
    linkSelection.current = link
    input.current.accept = link ? '.csv,.tsv' : acceptedFiles(previous, target.next)
    input.current.click()
  }

  function loadTables(tables: ImportedTable[], destination: UploadTarget, confirmed = false) {
    const currentDoc = session.snapshot().doc
    const previous = currentDoc.cells.find((c) => c.id === destination.replace)
    let ids: string[]
    if (previous?.disabled) throw new Error('Réactivez la cellule avant de remplacer son contenu.')
    if (previous?.type === 'data') {
      const [table] = tables
      if (tables.length !== 1 || linkedFormat(previous))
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
            action: () => {
              if (session.snapshot().doc !== currentDoc)
                throw new Error('Le carnet a changé. Relancez l’import.')
              loadTables(tables, destination, true)
            },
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
    const message =
      ids.length > 1
        ? ids.length + ' tableaux importés'
        : count === 1
          ? '1 ligne importée'
          : count.toLocaleString('fr-FR') + ' lignes importées'
    if (previous?.type !== 'data') toast.success(message)
    if (!destination.next) jump(ids[0])
    close()
    // Les données ne déclenchent aucun code. Rendre la main entre les grandes feuilles.
    void (async () => {
      const doc = session.snapshot().doc
      const ticket = request.current
      for (const id of ids) {
        if (ticket !== request.current || session.snapshot().doc !== doc || session.snapshot().running)
          return
        await session.run(id)
        if (previous?.type === 'data' && session.snapshot().doc === doc) offerRefresh(id, message)
        if (ids.length > 1) await new Promise((resolve) => setTimeout(resolve, 0))
      }
      if (destination.next && ticket === request.current && session.snapshot().doc === doc)
        await startAnalysis(workspace, destination.next, ids[0])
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

  function importFile(file: File, destination = target, link = false) {
    return withImport(async (ticket) => {
      active.current?.dispose()
      const reader = new ImportClient()
      active.current = reader
      const result = await readImport(file, doc, destination, reader, link).catch((error) => {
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
      if (result.kind === 'image' || result.kind === 'markdown') {
        const content = result.kind === 'image' ? result.note : result
        const command = insertNote(session.snapshot().doc, destination, content)
        session.dispatch(command)
        jump(command.cells[0].id)
        close()
        toast.success(result.kind === 'image' ? 'Image ajoutée à la note.' : 'Note Markdown ajoutée.')
        return
      }
      if (result.kind === 'linked') {
        const { cell, index, beside } = result
        const { environment } = session.snapshot()
        const label = linkedLabel(cell)
        if (beside && appMode)
          throw new Error(
            '« ' +
              beside.consumer +
              ' » attend un tableau intégré. Choisissez un CSV ou TSV de 5 Mio maximum ou passez en mode Édition pour lier ce fichier séparément.',
          )
        if (cell.delimited && environment && !environment.csvFiles)
          throw new Error(
            'Ce profil ne lit pas les CSV et TSV liés. Utilisez le navigateur ou un profil Podman à jour.',
          )
        if (environment && file.size > environment.maxFileMiB * 1024 * 1024)
          throw new Error(
            'Le profil Podman choisi accepte jusqu’à ' +
              environment.maxFileMiB +
              ' Mio par calcul. Sélectionnez un autre environnement.',
          )
        async function attach(active: number) {
          if (!(await session.attachFile(cell, file, index)) || request.current !== active) return
          if (!environment) close()
          if (destination.next) return startAnalysis(workspace, destination.next, cell.id)
          jump(cell.id)
          offerRefresh(
            cell.id,
            'Fichier ' +
              label +
              ' lié à « ' +
              cell.name +
              ' ». Les requêtes SQL lisent le fichier entier.',
          )
        }
        if (!environment && !beside) return attach(ticket)

        const size = file.size / (1024 * 1024)
        const volume =
          size < 0.01 ? 'moins de 0,01' : size.toLocaleString('fr-FR', { maximumFractionDigits: 2 })
        const transfer = environment
          ? 'Pour afficher un aperçu avec le profil Podman « ' +
            environment.label +
            ' », Trame enverra une copie temporaire du fichier complet (' +
            volume +
            ' Mio). ' +
            (environment.reuseParquet
              ? 'Le serveur pourra réutiliser cette copie pour les prochains calculs.'
              : 'Chaque nouvelle lecture avec Podman renverra le fichier complet.')
          : ''
        setOverlay({
          title: beside
            ? 'Lier le fichier ' + label + ' dans une nouvelle cellule ?'
            : 'Envoyer le fichier ' + label + ' au serveur local ?',
          description: beside
            ? '« ' +
              beside.consumer +
              ' » a besoin du tableau intégré « ' +
              beside.table +
              ' ». Trame le gardera intact et ajoutera le fichier juste en dessous. ' +
              transfer
            : transfer,
          confirm: environment ? 'Envoyer et lier' : 'Ajouter en dessous',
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
    next: target.next,
    busy,
    importError,
    setImportError,
    previous,
    chooseFile: () => chooseFile(),
    linkDelimited: () => chooseFile(true),
    importSelected: (file: File) => importFile(file, target, linkSelection.current),
    askImport,
    importFile,
    paste,
    uploadCell,
    cancelImport,
    loadTables,
  }
}

export async function startAnalysis(
  { session, insert }: Pick<Workspace, 'session' | 'insert'>,
  type: NonNullable<UploadTarget['next']>,
  sourceId: string,
) {
  const state = session.snapshot()
  const table = state.doc.cells.find((cell) => cell.id === sourceId)
  if (!table || table.type !== 'data' || table.disabled || state.running) return
  const rows = state.results[sourceId]?.value
  if (type === 'chart' && Array.isArray(rows) && rows.length > 1000)
    throw new Error(
      'Table importée. Pour tracer plus de 1 000 lignes, cliquez sur « Interroger en SQL » puis regroupez les données.',
    )
  const index = state.doc.cells.indexOf(table) + 1
  const { cell, preview } = planInsertion(state, type, index, table)
  insert(cell, index)
  if (preview) await session.previewChart(cell.id)
}
