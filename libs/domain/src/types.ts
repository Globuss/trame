import type { CellLanguage, FunctionReference } from '../../execution-contract/src'

export type Language = CellLanguage
export type CellType = Language | 'markdown' | 'data' | 'chart' | 'parameter' | 'quality'
export const coverColors = ['blue', 'green', 'orange', 'iris', 'rose', 'slate'] as const
export type CoverColor = (typeof coverColors)[number]

export interface Cell {
  id: string
  type: CellType
  name: string
  source: string
  disabled?: true
  images?: Record<string, string>
  dependsOn: string[]
  engine?: 'sqlite' | 'duckdb'
  /** Une vue DuckDB expose sa requête entière. Le résultat affiché est un aperçu. */
  view?: true
  /** Placeholder only. File handles belong to a live session. */
  parquet?: true
  delimited?: 'csv' | 'tsv'
  /** Empreinte publique de la table versionnée. La clé d'accès reste hors du carnet. */
  lakeId?: string
  bindings?: FunctionReference[]
}

export interface Notebook {
  schemaVersion: 1
  id: string
  title: string
  cover?: CoverColor
  updatedAt: string
  cells: Cell[]
}

export type Command =
  | { type: 'rename'; title: string }
  | { type: 'cover'; cover: CoverColor }
  | { type: 'insert'; cell: Cell; index: number }
  | { type: 'importCells'; cells: Cell[]; index: number; replaceNote?: Pick<Cell, 'id' | 'source'> }
  | {
      type: 'convert'
      id: string
      to: CellType
      source: string
      dependsOn: string[]
      name?: string
      engine?: Cell['engine']
      view?: true
      parquet?: true
      delimited?: 'csv' | 'tsv'
    }
  | { type: 'replace'; changes: { id: string; source: string }[] }
  | {
      type: 'update'
      id: string
      patch: Partial<
        Pick<
          Cell,
          | 'source'
          | 'name'
          | 'dependsOn'
          | 'bindings'
          | 'engine'
          | 'view'
          | 'images'
          | 'disabled'
          | 'lakeId'
        >
      >
    }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; index: number }

export interface DomainEvent {
  type: Command['type']
  notebookId: string
  cellId?: string
  invalidated: string[]
  at: string
}

type SourceFields = Pick<Cell, 'parquet' | 'delimited'>

export function isLakeId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}

export function linkedFormat(cell?: SourceFields) {
  return cell?.parquet ? 'parquet' : cell?.delimited
}

// Une lecture SQL complète d'un instantané DuckLake reste un tableau réutilisable.
// Seule la source porte lakeId, et une lecture tronquée devient une vue à l'exécution.
export function isTablePreview(
  source?: Pick<Cell, 'view' | 'parquet' | 'delimited' | 'lakeId'>,
  output?: { view?: true },
) {
  return !!(source?.view || output?.view || source?.lakeId || linkedFormat(source))
}

export function linkedLabel(cell?: SourceFields) {
  const format = linkedFormat(cell)
  return format === 'parquet'
    ? 'Parquet'
    : format === 'csv'
      ? 'CSV'
      : format === 'tsv'
        ? 'TSV'
        : undefined
}
