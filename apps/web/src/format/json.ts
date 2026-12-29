import { format } from 'jsonc-parser'

export function formatJson(source: string) {
  // Valider du JSON strict, puis ne changer que les espaces. Un aller-retour via
  // JSON.stringify arrondirait certains grands identifiants et perdrait les clés en double.
  JSON.parse(source)
  const edits = format(source, undefined, { tabSize: 2, insertSpaces: true, eol: '\n' })
  // Assembler le tableau en une passe, sans le recopier pour chaque retrait.
  const parts: string[] = []
  let start = 0
  for (const { offset, length, content } of edits) {
    parts.push(source.slice(start, offset), content)
    start = offset + length
  }
  parts.push(source.slice(start))
  return parts.join('')
}
