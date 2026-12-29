import { toast } from 'sonner'
import { sqlMutationTarget, type Cell, type Command } from '@trame/domain'
import { isSqlPreview } from '@/lib/sql-query'
import { asError, type Session } from '@/lib/session'
import { readConfig, type ChartConfig } from './settings'

type Binding = NonNullable<Cell['bindings']>[number]
type CellSession = Pick<Session, 'snapshot' | 'dispatch' | 'run' | 'previewChart' | 'stop'>
export type SettingsPatch = Partial<Pick<Cell, 'source' | 'name' | 'dependsOn' | 'engine' | 'view'>>

function reportError(error: unknown) {
  toast.error(asError(error))
}

export function cellCommands(
  cell: Cell,
  index: number,
  session: CellSession,
  blocked = !!cell.disabled,
) {
  const preview = () => !blocked && session.previewChart(cell.id).catch(reportError)

  function send(command: Command, separateUndo = false) {
    try {
      session.dispatch(command, { separateUndo })
    } catch (error) {
      reportError(error)
    }
  }

  function update(source: string, separateUndo = false) {
    if (source !== cell.source) send({ type: 'update', id: cell.id, patch: { source } }, separateUndo)
  }

  function attachImage(source: string, images: NonNullable<Cell['images']>) {
    const current = session.snapshot().doc.cells.find((c) => c.id === cell.id)
    if (current?.type !== 'markdown') throw new Error('Cette note n’est plus disponible.')
    session.dispatch({
      type: 'update',
      id: cell.id,
      patch: { source, images: { ...current.images, ...images } },
    })
  }

  function updateTable(source: string) {
    try {
      session.dispatch({ type: 'update', id: cell.id, patch: { source } })
      if (!blocked) void session.run(cell.id).catch(reportError)
    } catch (error) {
      reportError(error)
    }
  }

  function reference(id: string, name?: string, alias?: string) {
    // Une complétion peut suivre une autre saisie avant le prochain rendu.
    const { doc, results } = session.snapshot()
    const current = doc.cells.find((c) => c.id === cell.id)!
    const dependsOn = current.dependsOn.includes(id) ? current.dependsOn : [...current.dependsOn, id]
    if (name && !current.bindings?.some((b) => b.cellId === id && b.name === name)) {
      const bindings = [...(current.bindings ?? []), { cellId: id, name, alias: alias ?? name }]
      send({ type: 'update', id: cell.id, patch: { dependsOn, bindings } })
    } else if (!name) {
      const input = doc.cells.find((c) => c.id === id)
      const duckdb =
        current.type === 'sql' &&
        current.engine !== 'duckdb' &&
        input &&
        (isSqlPreview(input, results[id]) || sqlMutationTarget(current.source)?.name === input.name)
      if (!duckdb && dependsOn === current.dependsOn) return
      send({
        type: 'update',
        id: cell.id,
        patch: { dependsOn, ...(duckdb && { engine: 'duckdb' }) },
      })
    }
  }

  function unlink(binding: Binding) {
    const bindings = cell.bindings!.filter((b) => b !== binding)
    const dependsOn = bindings.some((b) => b.cellId === binding.cellId)
      ? cell.dependsOn
      : cell.dependsOn.filter((id) => id !== binding.cellId)
    send({ type: 'update', id: cell.id, patch: { dependsOn, bindings } })
  }

  function saveSettings(patch: SettingsPatch) {
    // Une simple consultation des réglages ne doit pas invalider les résultats.
    const { name, source, dependsOn, engine } = patch
    if (
      (name === undefined || name === cell.name) &&
      (source === undefined || source === cell.source) &&
      (engine === undefined || engine === (cell.engine ?? 'sqlite')) &&
      (!Object.hasOwn(patch, 'view') || patch.view === cell.view) &&
      (!dependsOn ||
        (dependsOn.length === cell.dependsOn.length &&
          dependsOn.every((id, i) => cell.dependsOn[i] === id)))
    )
      return
    // Le formulaire affiche les erreurs de validation sans perdre le brouillon.
    session.dispatch({ type: 'update', id: cell.id, patch })
    if (cell.type === 'chart') void preview()
    if (!blocked && cell.type === 'parameter') void session.run(cell.id).catch(reportError)
  }

  function enableView(run: () => void) {
    const { doc, running } = session.snapshot()
    const current = doc.cells.find((c) => c.id === cell.id)
    if (
      blocked ||
      running ||
      current?.type !== 'sql' ||
      current.engine !== 'duckdb' ||
      current.disabled ||
      current.view ||
      current.source !== cell.source
    )
      return
    try {
      saveSettings({ view: true })
      // Conserver les vérifications de confiance et de profil du carnet.
      run()
    } catch (error) {
      reportError(error)
    }
  }

  function chooseChartKind(kind: ChartConfig['kind']) {
    const current = readConfig(cell)
    if (kind !== current.kind) update(JSON.stringify({ ...current, kind }))
    void preview()
  }

  return {
    move: (n: number) => send({ type: 'move', id: cell.id, index: index + n }),
    stop: () => session.stop(),
    toggleDisabled() {
      const current = session.snapshot()
      const target = current.doc.cells.find((c) => c.id === cell.id)
      if (!target || target.disabled !== cell.disabled || current.running) return
      send({ type: 'update', id: cell.id, patch: { disabled: cell.disabled ? undefined : true } })
      if (current.interactive && !cell.disabled && cell.type !== 'markdown')
        toast.info('Cellule désactivée. La mémoire partagée du mode interactif a été réinitialisée.')
    },
    update,
    attachImage,
    updateTable,
    reference,
    unlink,
    saveSettings,
    saveQuality(patch: Pick<Cell, 'source' | 'dependsOn'>) {
      if (cell.type !== 'quality') return
      if (patch.dependsOn[0] === cell.dependsOn[0]) update(patch.source)
      else send({ type: 'update', id: cell.id, patch }, true)
    },
    enableView,
    chooseChartKind,
  }
}
