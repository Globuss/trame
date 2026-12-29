import type { Cell } from '@trame/domain'

export type FormatRequest = Pick<Cell, 'type' | 'engine' | 'source'>
export type FormatResult = { source: string } | { error: string }

export function canFormat(type: Cell['type']) {
  return ['sql', 'python', 'rust', 'javascript', 'typescript', 'data'].includes(type)
}

// Seuls les messages écrits par Trame peuvent sortir du worker.
export class FormatError extends Error {}
