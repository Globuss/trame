/** Positions UTF-16 dans le SQL d'origine, hors alias. Zéro signale une version
 * incomplète, invalide ou hors limite. L'exécution doit alors être refusée. */
export type SqlTable = { name: string; revision?: number; from: number; to: number }

type Token = { text: string; from: number; to: number }

// Analyse lexicale sans arbre ni copie de la requête. Chaque chaîne, commentaire
// ou paramètre forme un seul jeton, même en cours de saisie.
function lexer(source: string) {
  const token =
    /\s+|--[^\r\n]*|\/\*|e'(?:[^'\\]|\\.|'')*(?:'|$)|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[^\]]*(?:\]|$)|\$(?:[a-z_]\w*)?\$|[:@]?[\w$\u0080-\uffff]+|./isy
  const block = /\/\*|\*\//g
  return (from: number): Token => {
    token.lastIndex = from
    for (let m; (m = token.exec(source));) {
      const raw = m[0]
      if (/^\s|^--/.test(raw)) continue
      if (raw === '/*') {
        block.lastIndex = token.lastIndex
        let depth = 1
        for (let b; depth && (b = block.exec(source));) depth += b[0] === '/*' ? 1 : -1
        if (depth) break
        token.lastIndex = block.lastIndex
        continue
      }
      if (raw.length >= 2 && raw.startsWith('$') && raw.endsWith('$')) {
        const end = source.indexOf(raw, token.lastIndex)
        return { text: '', from: m.index, to: end === -1 ? source.length : end + raw.length }
      }
      // 64 caractères pour un nom de cellule, plus deux délimiteurs éventuels.
      // Garder le préfixe d'une version trop longue pour la signaler comme invalide.
      const text = raw.length <= 66 ? raw.toLowerCase() : raw.startsWith('@') ? '@' : ''
      return { text, from: m.index, to: token.lastIndex }
    }
    return { text: '', from: source.length, to: source.length }
  }
}

function reference(table: Token, next: ReturnType<typeof lexer>): SqlTable | undefined {
  const { text, from, to } = table
  const quoted = /^(".*"|`.*`|\[.*\])$/.test(text)
  const name = quoted ? text.slice(1, -1) : text
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) return
  const after = next(to)
  if (after.text === '.' || after.text === '(') return // schéma ou fonction de table
  let version: Token
  let digits: string
  if (after.from === to && after.text.startsWith('@')) {
    version = after
    digits = /^@v(\d+)$/.exec(after.text)?.[1] ?? ''
  } else {
    // « FROM ventes version » est aussi une table avec un alias SQL valide.
    if (after.text !== 'version') return { name, from, to }
    const as = next(after.to)
    if (as.text !== 'as') return { name, from, to }
    const of = next(as.to)
    version = of.text === 'of' ? next(of.to) : of
    digits = of.text === 'of' ? version.text : ''
  }
  const n = Number(digits)
  const valid =
    /^\d+$/.test(digits) &&
    Number.isSafeInteger(n) &&
    n > 0 &&
    !/^[-+./*%|&^!?=<>:~@]/.test(next(version.to).text)
  return { name, from, to: version.to, revision: valid ? n : 0 }
}

const clauseEnd =
  /^(?:select|where|group|order|having|window|qualify|union|intersect|except|limit|offset|returning|set|;)$/
const expression = /^(?:extract|substring|substr|trim|overlay)$/
const maxReferences = 4096

/** Tables simples dans FROM et JOIN. Les alias et la portée des CTE restent
 * interprétés par le moteur SQL. Une sous-requête a sa propre liste de tables. */
export function sqlTables(source: string): SqlTable[] {
  if (!/\b(?:from|join)\b/i.test(source)) return []
  const next = lexer(source)
  const tables: SqlTable[] = []
  const lists = new Set<number>()
  const expressions = new Set<number>()
  let depth = 0
  let previous = ''
  let expected = false
  for (let t = next(0); t.from < source.length; t = next(t.to)) {
    if (expected) {
      const ref = reference(t, next)
      // Une liste de deux millions de caractères peut contenir un million de
      // références. Signaler le dépassement plutôt que renvoyer un plan partiel.
      if (ref && tables.length === maxReferences) return [...tables, { ...ref, revision: 0 }]
      if (ref) tables.push(ref)
    }
    expected = false
    const word = t.text
    if (word === '(') {
      depth++
      if (expression.test(previous)) expressions.add(depth)
    } else if (word === ')') {
      expressions.delete(depth)
      lists.delete(depth)
      if (depth) depth--
    } else if (
      word === 'join' ||
      (word === 'from' && previous !== 'distinct' && !expressions.has(depth))
    ) {
      lists.add(depth)
      expected = true
    } else if (word === ',' && lists.has(depth)) expected = true
    else if (clauseEnd.test(word)) lists.delete(depth)
    previous = word
  }
  return tables
}
