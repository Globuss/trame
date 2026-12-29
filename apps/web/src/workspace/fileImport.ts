import { linkedFormat, linkedLabel, type Cell, type Notebook, type Command } from '@trame/domain'
import { linkedFileFormat } from '@trame/execution-contract'
import { maxUploadBytes } from '@/lib/tableBounds'
import { linkedFileBlocker } from '@/lib/linkedSource'
import { isNoteImage, noteImageAccept, readNoteImage } from '@/lib/noteImages'
import type { ImportedTable, ImportReader, Inspection } from '@/imports/contract'
import { freshName, makeCell } from '@/lib/templates'
import { emptyNote, isNewNote } from './cellPlans'

export type UploadTarget = {
  index: number
  replace?: string
  pastedSource?: string
  next?: 'chart' | 'quality'
}
type FileContents =
  | { kind: 'linked'; cell: Cell; index: number; beside?: { table: string; consumer: string } }
  | { kind: 'image'; note: Awaited<ReturnType<typeof readNoteImage>> }
  | Inspection

const tableFormats = '.csv,.tsv,.xlsx,.json,.jsonl,.ndjson,.geojson,.sqlite,.sqlite3,.db'
const dataFormats = tableFormats + ',.parquet'
export function acceptedFiles(previous?: Cell, next?: UploadTarget['next']) {
  const format = linkedFormat(previous)
  if (format) return '.' + format
  if (next === 'chart') return tableFormats
  if (previous?.type === 'data' || next) return dataFormats
  return [dataFormats, '.md,.markdown', '.ipynb', noteImageAccept].join(',')
}

export async function readImport(
  file: File,
  doc: Notebook,
  target: UploadTarget,
  reader: ImportReader,
  linkDelimited = false,
): Promise<FileContents> {
  const previous = doc.cells.find((c) => c.id === target.replace)
  if (target.next && (isNoteImage(file) || /\.(md|markdown|ipynb)$/i.test(file.name)))
    throw new Error('Choisissez une table, par exemple un fichier CSV ou Excel.')
  if (target.replace && !previous) throw new Error('La destination de cet import a changé.')
  if (previous?.disabled) throw new Error('Réactivez la cellule avant de remplacer son contenu.')
  // Un fichier lié est transmis directement à DuckDB. Ne jamais le lire en
  // texte ou l’encoder en JSON pour décider de sa destination.
  const expected = linkedFormat(previous)
  const format = linkedFileFormat(file.name)
  const delimited = format !== 'parquet'
  if (expected && !file.name.toLowerCase().endsWith('.' + expected))
    throw new Error('Choisissez un fichier ' + linkedLabel(previous) + ' pour cette source.')
  if (linkDelimited && !delimited) throw new Error('Choisissez un fichier CSV ou TSV à lier.')
  if (
    expected ||
    /\.parquet$/i.test(file.name) ||
    (delimited && (linkDelimited || file.size > maxUploadBytes))
  ) {
    if (target.next === 'chart')
      throw new Error(
        'Pour tracer un graphique sur ce fichier, choisissez « Importer un fichier », puis regroupez les données avant de créer le graphique.',
      )
    if (target.pastedSource !== undefined)
      throw new Error(
        'Enregistrez ce tableau dans un fichier CSV ou TSV puis déposez-le dans le carnet.',
      )
    const index = Math.min(doc.cells.length, target.index)
    if (expected && previous) return { kind: 'linked', cell: previous, index }
    const blocker = previous && linkedFileBlocker(doc, previous)
    const targetCell = blocker ? undefined : (previous ?? emptyNote(doc))
    const name = targetCell?.type === 'data' ? targetCell.name : freshName(doc, 'table_' + format)
    const cell = makeCell('data', name, '')
    if (targetCell) cell.id = targetCell.id
    if (format === 'parquet') cell.parquet = true
    else cell.delimited = format
    if (previous && blocker)
      return {
        kind: 'linked',
        cell,
        index: doc.cells.indexOf(previous) + 1,
        beside: { table: previous.name, consumer: blocker.name },
      }
    return { kind: 'linked', cell, index }
  }
  if (isNoteImage(file)) {
    if (previous && previous.type !== 'markdown')
      throw new Error('Une image ne peut pas remplacer un tableau.')
    return { kind: 'image', note: await readNoteImage(file) }
  }
  // Ne jamais ouvrir un carnet lors du remplacement d’une source.
  return reader.open(
    file,
    !target.next && previous?.type !== 'data' && target.pastedSource === undefined,
  )
}

export function pastedFile(text: string) {
  const start = text.trimStart().slice(0, 16384)
  const json = /^(?:\[\s*\{|\[\s*\]|\{\s*["}])/.test(start)
  const lines = json && /^\{[^\r\n]*\}[ \t]*[\r\n]+\s*\{/.test(start)
  return new File([text], lines ? 'tableau.jsonl' : json ? 'tableau.json' : 'tableau.csv')
}

export function insertNote(
  doc: Notebook,
  target: UploadTarget,
  content: Pick<Cell, 'source' | 'images'>,
): Extract<Command, { type: 'importCells' }> {
  const note = target.replace ? doc.cells.find((cell) => cell.id === target.replace) : emptyNote(doc)
  if (target.replace && (!note || note.disabled || note.source || note.type !== 'markdown'))
    throw new Error('La destination a changé. Relancez l’import.')
  const cell = makeCell(
    'markdown',
    note?.name ?? freshName(doc, content.images ? 'image' : 'note'),
    content.source,
  )
  if (content.images) cell.images = content.images
  return {
    type: 'importCells',
    cells: [cell],
    index: note ? doc.cells.indexOf(note) : Math.min(target.index, doc.cells.length),
    replaceNote: note && { id: note.id, source: '' },
  }
}

export function insertTables(
  doc: Notebook,
  target: UploadTarget,
  tables: ImportedTable[],
): Extract<Command, { type: 'importCells' }> {
  const note = target.replace ? doc.cells.find((c) => c.id === target.replace) : emptyNote(doc)
  if (
    target.replace &&
    (!note || note.type !== 'markdown' || note.source !== (target.pastedSource ?? ''))
  )
    throw new Error('La cellule de destination a changé. Relancez l’import.')
  const names = { ...doc, cells: [...doc.cells] }
  const cells = tables.map((t) => {
    const name = freshName(names, t.name.replace(/\.(csv|tsv|xlsx|json|geojson|jsonl|ndjson)$/i, ''))
    const cell = makeCell('data', name, t.source)
    names.cells.push(cell)
    return cell
  })
  if (note && cells.length) {
    cells[0].id = note.id
    if (!isNewNote(note)) cells[0].name = note.name
  }
  return {
    type: 'importCells',
    cells,
    index: note ? doc.cells.indexOf(note) : Math.min(doc.cells.length, target.index),
    replaceNote: note && { id: note.id, source: note.source },
  }
}
