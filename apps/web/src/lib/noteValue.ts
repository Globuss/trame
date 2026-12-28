// Une référence peut sélectionner une ligne et une colonne. La grammaire
// n'autorise ni appel, ni expression, ni chaîne d'accès à des propriétés.
const path =
  /([a-z][a-z0-9_]{0,63})(?:\[(\d{1,9})\])?(?:\.([a-zA-Z_]\w{0,255})|\["([^"\r\n]{1,1536})"\])?/
const exact = new RegExp('^' + path.source + '$')
export const noteReference = new RegExp('\\{\\{\\s*(' + path.source + ')\\s*\\}\\}', 'g')

export type NoteReference = {
  name: string
  row?: number
  column?: string
  count?: boolean
}

export function readNoteValue(text: string): NoteReference | undefined {
  const match = exact.exec(text)
  if (!match) return
  const [, name, index, field, quoted] = match
  return {
    name,
    row: index === undefined ? undefined : Number(index),
    count: index === undefined && field === 'length',
    column:
      field ??
      quoted?.replace(/\\u([\da-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))),
  }
}

// Un intitulé issu d'un fichier peut contenir du Markdown, une adresse ou
// même la fin d'une référence. L'insérer dans une note ne doit rien activer.
export function columnReference(name: string, key: string, row?: number) {
  if (!key || key.length > 256) return
  const base = row === undefined ? name : name + '[' + row + ']'
  if (/^[A-Za-z]\w*$/.test(key) && key !== 'length') return base + '.' + key
  const safe = key.replace(/[^ \p{L}\p{N}()%,+€-]/gu, (ch) =>
    ch
      .split('')
      .map((unit) => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
      .join(''),
  )
  return base + '["' + safe + '"]'
}
