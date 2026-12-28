import { openNotebook, type Cell, type Notebook } from '@trame/domain'
import { importJupyter } from '@/lib/jupyter'
import { readTables } from '@/lib/tabular'
import { freshName, makeCell } from '@/lib/templates'
import { emptyNote } from './cellPlans'

export type UploadTarget = { index: number; replace?: string }
export type Table = Awaited<ReturnType<typeof readTables>>[number]
type FileContents =
  | { kind: 'parquet'; cell: Cell; index: number }
  | { kind: 'notebook'; doc: Notebook; application: boolean; warnings: string[] }
  | { kind: 'tables'; tables: Table[]; skipped: string[] }

export function acceptedFiles(previous?: Cell) {
  return previous?.parquet
    ? '.parquet'
    : previous?.type === 'data'
      ? '.csv,.xlsx'
      : '.json,.ipynb,.csv,.xlsx,.parquet'
}

// Ne jamais interpréter un remplacement de données comme l’ouverture d’un carnet.
export async function readImport(
  file: File,
  doc: Notebook,
  target: UploadTarget,
): Promise<FileContents> {
  const previous = doc.cells.find((c) => c.id === target.replace)
  if (previous?.parquet || /\.parquet$/i.test(file.name)) {
    if (previous?.type === 'data' && !previous.parquet)
      throw new Error(
        'Importez le fichier Parquet dans une nouvelle cellule pour conserver les liaisons existantes.',
      )
    const empty = previous ?? emptyNote(doc)
    const name = freshName(doc, 'table_parquet')
    const source = empty?.parquet ? empty : makeCell('data', name, '')
    const cell: Cell = { ...source, id: empty?.id ?? source.id, parquet: true }
    return { kind: 'parquet', cell, index: Math.min(doc.cells.length, target.index) }
  }
  if (/\.ipynb$/i.test(file.name) && !target.replace) {
    if (file.size > 16 * 1024 * 1024) throw new Error('Ce carnet Jupyter dépasse 16 Mio.')
    const { doc, warnings } = importJupyter(await file.text(), file.name)
    return { kind: 'notebook', doc, warnings, application: false }
  }
  if (file.name.toLowerCase().endsWith('.json') && !target.replace) {
    if (file.size > 8 * 1024 * 1024) throw new Error('Ce carnet dépasse 8 Mio.')
    const { notebook, application } = openNotebook(await file.text())
    return { kind: 'notebook', doc: notebook, application, warnings: [] }
  }
  const skipped: string[] = []
  const tables = await readTables(file, (message) => skipped.push(message))
  return { kind: 'tables', tables, skipped }
}
