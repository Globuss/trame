export type Row = Record<string, unknown>
export type Table = { name: string; rows: Row[] }
export const maxUploadBytes = 5 * 1024 * 1024
export const maxTableBytes = 2 * 1024 * 1024
export const maxRows = 20_000
export const maxColumns = 200
export const maxCells = 100_000
export const maxResultCells = 500_000

// La première ligne contient les noms des colonnes.
export function checkDimensions(rows: number, columns: number) {
  if (rows > maxRows + 1 || columns > maxColumns || (rows - 1) * columns > maxCells) {
    throw new Error('Table trop grande. Maximum 20 000 lignes, 200 colonnes et 100 000 valeurs.')
  }
}
