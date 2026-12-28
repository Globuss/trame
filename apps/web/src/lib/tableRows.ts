import { checkDimensions, maxTableBytes, type Row, type Table } from './tableBounds'

const encoder = new TextEncoder()

export function makeTable(name: string, values: unknown[][]): Table {
  if (!values.length) throw new Error('Le fichier est vide.')
  checkDimensions(values.length, values[0].length)
  const headers = values[0].map((value) =>
    String(value ?? '')
      .trim()
      .normalize('NFC'),
  )
  const names = new Set<string>()
  for (const header of headers) {
    if (!header) throw new Error('Chaque colonne doit avoir un titre dans « ' + name + ' ».')
    if (header.length > 256 || header.includes('\0')) throw new Error('Titre de colonne invalide.')
    const key = header.toLowerCase()
    if (names.has(key)) throw new Error('Colonne en double dans « ' + name + ' » : ' + header)
    names.add(key)
  }
  const rows: Row[] = []
  let bytes = 2
  for (let i = 1; i < values.length; i++) {
    const row = values[i]
    if (row.length !== headers.length) {
      throw new Error('Nombre de colonnes incohérent à la ligne ' + (i + 1) + ' de « ' + name + ' ».')
    }
    if (row.every((value) => value === null || value === '')) continue
    const record = Object.fromEntries(headers.map((field, j) => [field, row[j]]))
    bytes += encoder.encode(JSON.stringify(record)).length + (rows.length ? 1 : 0)
    if (bytes > maxTableBytes) throw new Error('Le tableau converti dépasse 2 Mio. Réduisez le fichier.')
    rows.push(record)
  }
  if (!rows.length) throw new Error('Aucune ligne de données dans « ' + name + ' ».')
  return { name, rows }
}
