import { tableNumber } from '@/lib/numbers'

export { tableNumber }

export function tableValue(value: unknown): string {
  if (value == null) return 'Sans valeur'
  if (value === '') return 'Vide'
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
