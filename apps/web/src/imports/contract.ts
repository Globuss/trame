import type { Notebook } from '@trame/domain'

export type ImportedTable = { name: string; source: string; count: number }
export type Sheet = {
  name: string
  header?: { initial: number; last: number }
}
export type Selection = { index: number; header?: number }
export type Preview = {
  columns: string[]
  rows: string[][]
  count: number
  warnings: string[]
}
export type Collection = { kind: 'collection'; format?: 'sqlite'; sheets: Sheet[]; skipped: string[] }
export type ImportedNotebook = {
  kind: 'notebook'
  doc: Notebook
  application: boolean
  warnings: string[]
}
export type Inspection =
  | ImportedNotebook
  | Collection
  | { kind: 'tables'; tables: ImportedTable[] }
  | { kind: 'markdown'; source: string }

export interface ImportReader {
  open(file: File, allowNotebook: boolean): Promise<Inspection>
  preview(selection: Selection): Promise<Preview>
  collect(selection: Selection[]): Promise<ImportedTable[]>
}
export type Request =
  | { type: 'open'; file: File; allowNotebook: boolean }
  | { type: 'preview'; selection: Selection }
  | { type: 'collect'; selection: Selection[] }
