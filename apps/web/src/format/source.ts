import { MAX_SOURCE } from '@trame/execution-contract'
import { FormatError, type FormatRequest, type FormatResult } from './contract'

async function pretty(source: string, type: 'javascript' | 'typescript') {
  const [prettier, estree, syntax] = await Promise.all([
    import('prettier/standalone'),
    import('prettier/plugins/estree'),
    type === 'typescript' ? import('prettier/plugins/typescript') : import('prettier/plugins/babel'),
  ])
  return prettier.format(source, {
    parser: type === 'typescript' ? 'typescript' : 'babel',
    plugins: [syntax.default, estree.default],
    embeddedLanguageFormatting: 'off',
    printWidth: 100,
    semi: false,
    singleQuote: true,
  })
}

async function format({ type, source, engine }: FormatRequest) {
  switch (type) {
    case 'sql':
      return (await import('./sql')).formatSql(source, engine ?? 'sqlite')
    case 'python': {
      const ruff = await import('@wasm-fmt/ruff_fmt/web')
      await ruff.default()
      return ruff.format(source, { quote_style: 'preserve' })
    }
    case 'rust':
      return (await import('./rust')).formatRust(source)
    case 'data':
      return (await import('./json')).formatJson(source)
    case 'javascript':
    case 'typescript':
      return pretty(source, type)
    default:
      throw new Error('Langage non pris en charge.')
  }
}

export async function formatSource(request: FormatRequest): Promise<FormatResult> {
  try {
    const source = (await format(request)).replace(/\r?\n$/, '')
    if (!source.trim()) return { error: 'Le formateur a renvoyé un résultat vide.' }
    if (source.length > MAX_SOURCE || new TextEncoder().encode(source).length > MAX_SOURCE)
      return { error: 'Le texte formaté dépasserait la limite de 2 Mio de la cellule.' }
    return { source }
  } catch (error) {
    if (error instanceof FormatError) return { error: error.message }
    return { error: 'Formatage impossible. Vérifiez la syntaxe. Le texte est resté intact.' }
  }
}
