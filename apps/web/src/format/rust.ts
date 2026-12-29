import { format } from '@scalar/rust-fmt'
import { FormatError } from './contract'

// Comme dans le runner, la cellule est un bloc dont la dernière expression donne le résultat.
const start = 'fn trame_cell() {\n'
const end = '\n}\n'

function formatBlock(source: string) {
  return format(start + source + end, {
    edition: '2021',
    newlineStyle: 'Unix',
    hardTabs: true,
    config: { trailing_semicolon: false },
  })
}

export async function formatRust(source: string): Promise<string> {
  if (!source.trim()) return source
  try {
    const block = await formatBlock(source)
    if (!block.startsWith(start) || !block.endsWith(end)) throw new Error()
    // Les tabulations de rustfmt distinguent le retrait du bloc des espaces dans les chaînes.
    const body = block.slice(start.length, -end.length)
    const result = body.replace(/^\t+/gm, (tabs) => '    '.repeat(tabs.length - 1))
    // Une tabulation peut aussi faire partie d'une chaîne multiligne.
    if ((await formatBlock(result)) !== block) throw new Error()
    return result
  } catch {
    throw new FormatError(
      'Impossible de formater cette cellule Rust sans risquer de modifier son contenu.',
    )
  }
}
