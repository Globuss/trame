import { parameterKinds, parseParameter, type Notebook } from '@trame/domain'

// Un libellé et une valeur saisis dans un formulaire sont du texte brut, même
// lorsqu’ils contiennent des caractères de mise en forme Markdown ou HTML.
function literal(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[`\\*_[\]~|]/g, '\\$&')
    .replace(/[\r\n]+/g, ' ')
}

export function exportMarkdown(doc: Notebook) {
  // Une définition par pièce jointe, même si une note la montre des centaines de fois.
  const definitions: string[] = []
  return [
    '# ' + doc.title,
    ...doc.cells.map((c, position) => {
      const status = c.disabled ? '*Cellule désactivée dans Trame*\n\n' : ''
      if (c.type === 'markdown') {
        if (!c.images) return status + c.source
        const ids = new Map<string, string>()
        return (
          status +
          c.source.replace(/\]\(attachment:([\w.-]{1,134})\)/g, (original, key: string) => {
            if (!c.images || !Object.hasOwn(c.images, key)) return original
            let label = ids.get(key)
            if (!label) {
              label = 'trame-' + (position + 1) + '-' + (ids.size + 1)
              ids.set(key, label)
              definitions.push('[' + label + ']: ' + c.images[key])
            }
            return '][' + label + ']'
          })
        )
      }
      if (c.type === 'parameter') {
        const { kind, label, value } = parseParameter(c.source)
        const display = typeof value === 'boolean' ? (value ? 'Oui' : 'Non') : String(value)
        return [
          status + '## ' + c.name,
          'Paramètre « ' + literal(label) + ' » de type ' + parameterKinds[kind],
          display ? 'Valeur « ' + literal(display) + ' »' : 'Texte vide',
        ].join('\n\n')
      }
      let size = 3
      for (const match of c.source.matchAll(/`+/g)) size = Math.max(size, match[0].length + 1)
      const codeFence = String.fromCharCode(96).repeat(size)
      const inputs = c.dependsOn.map((id) => doc.cells.find((d) => d.id === id)?.name)
      return [
        status + '## ' + c.name,
        inputs.length ? 'Utilise ' + inputs.join(', ') : '',
        codeFence + (['data', 'chart', 'quality'].includes(c.type) ? 'json' : c.type),
        c.source,
        codeFence,
      ].join('\n')
    }),
    ...definitions,
  ].join('\n\n')
}
