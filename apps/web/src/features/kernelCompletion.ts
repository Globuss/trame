import type { Completion, CompletionSource } from '@codemirror/autocomplete'
import type { Session } from '@/lib/session'

type Lookup = Session['queryKernel']

// Une demande explicite ne transmet que le nom à compléter. Le reste du
// document, les commentaires et les chaînes n'ont pas à franchir cette limite.
export function kernelCompletion(
  language: 'python' | 'r',
  lookup: () => Lookup | undefined,
): CompletionSource {
  return async (ctx) => {
    if (!ctx.explicit) return null
    const query = lookup()
    if (!query) return null
    const token = ctx.matchBefore(/[\p{L}\p{N}_.]+$/u)
    if (!token || !/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(token.text)) return null
    const source = token.text
    const values = await query(language, 'complete', source, Array.from(source).length)
    if (ctx.aborted || !Array.isArray(values)) return null
    const prefix = language === 'python' ? source.slice(0, source.lastIndexOf('.') + 1) : ''
    const options: Completion[] = []
    for (const label of values) {
      if (typeof label !== 'string' || !/^[\p{L}_.][\p{L}\p{N}_.]*$/u.test(label)) continue
      const symbol = prefix + label
      options.push({
        label,
        detail: language === 'python' ? 'Session Python' : 'Session R',
        type: 'variable',
        boost: 20,
        async info() {
          const text = await query(language, 'inspect', symbol, Array.from(symbol).length)
          if (typeof text !== 'string' || !text.trim()) return null
          const content = document.createElement('span')
          content.textContent = text
          return content
        },
      })
    }
    return options.length ? { from: token.from + prefix.length, options } : null
  }
}
