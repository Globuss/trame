import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { asError } from '@/lib/session'
import { schemaChanges } from '@/lib/sql-query'
import { freshName, makeCell } from '@/lib/templates'
import { emptyNote, isNewNote, isJsonTable } from './cellPlans'
import { failed } from './errors'
import { readImport, acceptedFiles, type Table, type UploadTarget } from './fileImport'
import type { Workspace } from './useWorkspace'
import type { Navigation } from './useNavigation'

export type FileImport = ReturnType<typeof useFileImport>

export function useFileImport(
  {
    session,
    state: { doc },
    insert,
    openImported,
  }: Pick<Workspace, 'session' | 'state' | 'insert' | 'openImported'>,
  { jump, setOverlay, close, overlay }: Pick<Navigation, 'jump' | 'setOverlay' | 'close' | 'overlay'>,
) {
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

  // Une lecture qui se termine après un changement de carnet ne doit pas
  // proposer les feuilles du classeur au nouveau carnet.
  useLayoutEffect(() => {
    setBusy(false)
    return () => {
      request.current++
    }
  }, [session])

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

  function loadRows(t: Table, target: UploadTarget, confirmed = false) {
    const source = JSON.stringify(t.rows)
    const activeDoc = session.snapshot().doc
    let id = target.replace ?? emptyNote(activeDoc)?.id
    const tableName = freshName(activeDoc, t.name.replace(/\.(csv|xlsx)$/i, ''))
    if (id) {
      const current = activeDoc.cells.find((c) => c.id === id)
      if (current?.type === 'data') {
        if (
          !confirmed &&
          activeDoc.cells.some((c) => c.dependsOn.includes(current.id)) &&
          isJsonTable(current.source)
        ) {
          const changes = schemaChanges(JSON.parse(current.source), t.rows)
          if (changes.length) {
            const details = changes.slice(0, 4).join(', ') + (changes.length > 4 ? '…' : '.')
            setOverlay({
              title: 'Les colonnes ont changé',
              description:
                'Les calculs liés à « ' +
                current.name +
                ' » peuvent échouer ou donner un autre résultat. ' +
                details,
              confirm: 'Remplacer quand même',
              action: () => loadRows(t, target, true),
            })
            return
          }
        }
        session.dispatch({ type: 'update', id, patch: { source } })
      } else
        session.dispatch({
          type: 'convert',
          id,
          to: 'data',
          source,
          dependsOn: [],
          name: current && isNewNote(current) ? tableName : undefined,
        })
    } else {
      const data = makeCell('data', tableName, source)
      insert(data, Math.min(activeDoc.cells.length, target.index))
      id = data.id
    }
    void session.run(id).catch(failed)
    toast.success(t.rows.length === 1 ? '1 ligne importée' : t.rows.length + ' lignes importées')
    jump(id)
    close()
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
      const result = await readImport(file, doc, destination)
      if (request.current !== ticket) return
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
      const { tables, skipped } = result
      if (tables.length === 1 && !skipped.length) loadRows(tables[0], destination)
      else setOverlay({ tables, target: destination, skipped })
    })
  }

  function paste(csv: string, destination = target) {
    void importFile(new File([csv], 'tableau.csv', { type: 'text/csv' }), destination)
  }

  function uploadCell(index: number, id: string, csv?: string) {
    if (csv !== undefined) return paste(csv, { index, replace: id })
    const current = session.snapshot().doc.cells.find((cell) => cell.id === id)
    askImport(current?.source.trim() ? { index: index + 1 } : { index, replace: id })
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
    loadRows,
  }
}
