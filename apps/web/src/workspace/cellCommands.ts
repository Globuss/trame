import { toast } from 'sonner'
import { anomaliesSql, parseQuality, type Cell, type CellType } from '@trame/domain'
import type { InsertType } from '@/features/Common'
import { functionAliases } from '@/lib/functionAliases'
import { freshName, makeCell, types } from '@/lib/templates'
import { isQueryVersion, isSqlPreview } from '@/lib/sql-query'
import { emptyNote, planConversion, planInsertion, requiresConfirmation } from './cellPlans'
import { failed, safe } from './errors'
import type { Workspace } from './useWorkspace'
import type { Navigation } from './useNavigation'
import type { FileImport } from './useFileImport'

export type CellCommands = ReturnType<typeof cellCommands>

export function cellCommands(
  { session, state, insert, run }: Pick<Workspace, 'session' | 'state' | 'insert' | 'run'>,
  {
    close,
    focus,
    setFocus,
    setOverlay,
  }: Pick<Navigation, 'close' | 'focus' | 'setFocus' | 'setOverlay'>,
  { askImport }: Pick<FileImport, 'askImport'>,
) {
  const { doc, running } = state

  function insertCall(cell: Cell, name: string) {
    safe(() => {
      const caller = makeCell('typescript', freshName(doc, 'appel_' + name), '', [cell.id])
      const alias = functionAliases(doc, caller)(cell, name)
      caller.source = alias + '()'
      caller.bindings = [{ cellId: cell.id, name, alias }]
      insert(caller, doc.cells.findIndex((c) => c.id === cell.id) + 1)
    })
  }
  function queryTable(cell: Cell, revision?: number) {
    if (running) return
    const output = state.results[cell.id]
    if (revision !== undefined) {
      const version = session.registry.get(cell.id, revision)
      if (isSqlPreview(cell) || !isQueryVersion(version)) {
        toast.error('Cette version ne contient pas de tableau disponible.')
        return
      }
    } else if (!output?.revision || output.error || output.stale) {
      toast.error('Actualisez le tableau avant de l’interroger.')
      return
    }
    setOverlay({ query: cell, revision })
  }
  function createQuery(
    table: Cell,
    source: string,
    execute: boolean,
    engine: NonNullable<Cell['engine']>,
  ) {
    const cell = makeCell('sql', freshName(doc, 'requete_' + table.name), source, [table.id])
    cell.engine = isSqlPreview(table, state.results[table.id]) ? 'duckdb' : engine
    insert(cell, doc.cells.findIndex((c) => c.id === table.id) + 1)
    close()
    if (execute) run(cell.id)
  }

  function inspectQuality(control: Cell, index: number) {
    if (running || control.type !== 'quality') return
    safe(() => {
      const table = doc.cells.find((cell) => cell.id === control.dependsOn[0])
      if (!table) throw new Error('Choisissez un tableau à contrôler.')
      const source = anomaliesSql(parseQuality(control.source), table.name)
      const query = makeCell('sql', freshName(doc, 'anomalies_' + table.name), source, [table.id])
      query.engine = 'duckdb'
      insert(query, index)
      run(query.id)
    })
  }

  function add(type: InsertType, index: number, from?: Cell) {
    if (type === 'upload') {
      askImport({ index })
      return
    }
    safe(() => {
      const { cell, preview } = planInsertion(state, type, index, from)
      const start = emptyNote(doc)
      if (type !== 'markdown' && start && start.id === focus) {
        convert(start, type, cell.source)
        return
      }
      insert(cell, index)
      if (type === 'data' || type === 'parameter') void session.run(cell.id).catch(failed)
      if (preview) void session.previewChart(cell.id).catch(failed)
    })
  }

  function convert(cell: Cell, to: CellType, text: string) {
    const { id } = cell
    const apply = () => {
      const { command, preview } = planConversion(session.snapshot(), cell, to, text, focus)
      session.dispatch(command)
      setFocus(id)
      if (cell.disabled) return
      if (to === 'parameter' || (to === 'data' && command.source)) void session.run(id).catch(failed)
      if (preview) void session.previewChart(id).catch(failed)
    }
    if (requiresConfirmation(cell, to, text)) {
      setOverlay({
        title: 'Convertir en « ' + types[to] + ' » ?',
        description:
          'Cette conversion remplace le contenu par une nouvelle configuration. Vous pourrez l’annuler depuis la barre d’outils.',
        confirm: 'Convertir',
        action: apply,
      })
    } else safe(apply)
  }

  function copyRows(name: string, rows: Record<string, unknown>[]) {
    safe(() => {
      const copy = makeCell('data', freshName(doc, name), JSON.stringify(rows))
      insert(copy, doc.cells.length)
      void session.run(copy.id).catch(failed)
    })
  }

  function duplicate(cell: Cell, index: number) {
    safe(() => {
      const copy = { ...cell, id: crypto.randomUUID(), name: freshName(doc, cell.name) }
      session.sqlHistory.inherit(cell, copy.id)
      insert(copy, index)
    })
  }

  function remove(cell: Cell) {
    setOverlay({
      title: 'Supprimer « ' + cell.name + ' » ?',
      description: 'Les résultats des cellules qui en dépendent devront être recalculés.',
      confirm: 'Supprimer',
      danger: true,
      action: () => session.dispatch({ type: 'remove', id: cell.id }),
    })
  }

  return {
    add,
    convert,
    insertCall,
    queryTable,
    createQuery,
    inspectQuality,
    copyRows,
    duplicate,
    remove,
  }
}
