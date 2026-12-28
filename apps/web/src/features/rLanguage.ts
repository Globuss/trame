import { StreamLanguage } from '@codemirror/language'

// Coloration légère disponible même avant le démarrage du moteur R.
export const rLanguage = StreamLanguage.define({
  name: 'r',
  languageData: { commentTokens: { line: '#' } },
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.eat('#')) {
      stream.skipToEnd()
      return 'comment'
    }
    if (stream.match(/^(?:if|else|function|for|in|repeat|while|next|break)(?![\w.])/)) return 'keyword'
    if (stream.match(/^(?:TRUE|FALSE|NULL|Inf|NaN|NA)(?![\w.])/)) return 'bool'
    if (stream.match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?[Li]?/)) return 'number'
    if (stream.match(/^[a-zA-Z.][\w.]*/))
      return stream.match(/^\s*\(/, false) ? 'variableName.function' : 'variableName'
    const mark = stream.next()
    if (mark === '"' || mark === "'" || mark === '`') {
      while (!stream.eol()) {
        const char = stream.next()
        if (char === mark) break
        if (char === '\\') stream.next()
      }
      return mark === '`' ? 'variableName' : 'string'
    }
    return null
  },
})
