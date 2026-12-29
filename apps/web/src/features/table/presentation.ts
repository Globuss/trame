import { tableNumber } from '@/lib/numbers'

export { tableNumber }

export function tableValue(value: unknown): string {
  if (value == null) return 'Non renseigné'
  if (value === '') return 'Texte vide'
  if (typeof value === 'string' && !value.trim()) return 'Espaces'
  if (typeof value === 'number') return tableNumber(value)
  if (typeof value === 'boolean') return value ? 'Oui' : 'Non'
  return typeof value === 'object' ? JSON.stringify(value) : String(value)
}

export function tableSize(rows: number, columns: number) {
  const lines = tableNumber(rows) + (rows > 1 ? ' lignes' : ' ligne')
  const fields = tableNumber(columns) + (columns > 1 ? ' colonnes' : ' colonne')
  return lines + ', ' + fields
}

type Row = Record<string, unknown>
export type Order = { field: string; dir: 1 | -1 }
export type Entry = { row: number; column: string; initial: string | number }

export function parseEntry(initial: Entry['initial'], text: string) {
  if (typeof initial === 'string') return text
  const decimal = text.trim().replace(',', '.')
  if (
    !/^[+-]?(?:(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal)
  )
    return undefined
  const value = Number(decimal.replace(/\s/g, ''))
  return Number.isFinite(value) ? value : undefined
}

export function updateEntry(rows: Row[], { row, column }: Entry, value: Entry['initial']) {
  const next = rows.slice()
  next[row] = { ...rows[row], [column]: value }
  return JSON.stringify(next)
}

export function sortRows(rows: Row[], order?: Order) {
  if (!order) return rows
  const { field, dir } = order
  return [...rows].sort((a, b) => {
    const x = Object.hasOwn(a, field) ? a[field] : null
    const y = Object.hasOwn(b, field) ? b[field] : null
    return (
      (typeof x === 'number' && typeof y === 'number'
        ? x - y
        : String(x).localeCompare(String(y), 'fr')) * dir
    )
  })
}
