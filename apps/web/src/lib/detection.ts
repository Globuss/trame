import Papa from 'papaparse'
import { SQLite } from '@codemirror/lang-sql'
import { affectedCells, type Cell, type CellType, type Language, type Notebook } from '@trame/domain'
import { cellLanguages } from '@trame/execution-contract'
import type { Output } from './session'

export type Suggestion =
  { kind: 'code'; languages: Language[]; source: string } | { kind: 'table'; source: string }

const fencedLanguages: Record<string, Language> = {
  sql: 'sql',
  python: 'python',
  py: 'python',
  javascript: 'javascript',
  js: 'javascript',
  typescript: 'typescript',
  ts: 'typescript',
  rust: 'rust',
  rs: 'rust',
  r: 'r',
}

// Un échantillon suffit pour proposer un import. Sa validation complète se fait
// seulement après confirmation, avec les mêmes règles que pour un fichier.
function resemblesTable(sample: string) {
  if (/^\s*\[\s*\{\s*"(?:[^"\\]|\\.){1,256}"\s*:/.test(sample)) return true
  if (!sample.includes('\n') || !/[,;\t]/.test(sample)) return false
  const { data, errors } = Papa.parse<string[]>(sample, {
    delimitersToGuess: ['\t', ';', ','],
    skipEmptyLines: 'greedy',
    preview: 8,
  })
  const titles = data[0]
  return (
    !errors.length &&
    data.length >= 2 &&
    titles.length >= 2 &&
    titles.length <= 200 &&
    titles.every((title) => title.trim() && title.length <= 256) &&
    data.every((row) => row.length === titles.length)
  )
}

const pythonPatterns = [
  /^(?:async\s+)?def\s+\w+\s*\(/,
  /^from\s+[\w.]+\s+import\s+/,
  /^import\s+[\w.]+(?:\s+as\s+\w+)?[ \t]*(?:$|\r?\n)/,
  /^(?:for\s+\w+\s+in|if|while|class)\s+[^\n]+:/,
  /^(?:print|range|len|sum|enumerate|sorted|zip|list|dict|float|int|str)\s*\(/,
  /^(?:\w+\s*=\s*)?\[[^\n]+\s+for\s+\w+\s+in\s+/,
  /^\w+\s*=\s*(?:(?:sum|len|range|sorted|enumerate)\s*\(|[^\n]+\n\s*print\s*\()/,
]

const rustPatterns = [
  /^(?:pub\s+)?(?:async\s+)?fn\s+\w+\s*\(/,
  /^(?:let\s+mut\s+\w+|use\s+(?:std|serde_json)::)/,
  /^(?:let|const)\s+\w+\s*:\s*(?:[iu](?:8|16|32|64|128|size)\b|f(?:32|64)\b|Vec<)/,
  /^(?:(?:let|const)\s+\w+\s*=\s*)?(?:json!\s*\(|vec!\s*\[|println!\s*\()/,
]

const typescriptPatterns = [
  /^(?:export\s+)?(?:interface|enum)\s+\w+\s*\{/,
  /^(?:export\s+)?type\s+\w+\s*=/,
  /^(?:export\s+)?(?:const|let|var)\s+\w+\s*:\s*\w+/,
  /^(?:function\s+\w+|(?:const|let)\s+\w+\s*=\s*)?\(\s*\w+\s*:\s*\w+/,
]

// Ces formes restent valides dans les deux langages.
const javascriptPatterns = [
  /^(?:export\s+)?(?:const|let|var)\s+\w+\s*=/,
  /^(?:async\s+)?function\s+\w+\s*\(/,
  /^console\.(?:log|table|warn|error)\s*\(/,
  /^(?:\w+|\([^)]*\))\s*=>/,
  /^(?:\w+|\[[^\n]*\])\.(?:map|reduce|filter|forEach|find|sort)\s*\(/,
]

export function detectContent(source: string): Suggestion | null {
  const sample = source.slice(0, 16_384)
  const text = sample.trimStart()
  if (!text) return null
  if (text.startsWith('```')) {
    const fence = /^```([a-z]+)[ \t]*\r?\n/i.exec(text)
    if (!fence) return null
    const name = fence[1].toLowerCase()
    const block = source.trim()
    if (!Object.hasOwn(fencedLanguages, name) || !block.endsWith('\n```')) return null
    const code = block.slice(fence[0].length, -4).replace(/\r$/, '')
    if (!code.trim() || code.includes('```')) return null
    return { kind: 'code', languages: [fencedLanguages[name]], source: code }
  }

  const code = (...languages: Language[]): Suggestion => ({ kind: 'code', languages, source })
  const query = text.replace(/^(?:--[^\n]*\n\s*)+/, '')
  if (/^(?:select\s+\S|with\s+(?:recursive\s+)?\w+\s+as\s*\(|values\s*\()/i.test(query))
    return code('sql')

  const body = text.replace(/^(?:(?:#|\/\/)[^\n]*\n\s*)+/, '')
  if (pythonPatterns.some((pattern) => pattern.test(body))) return code('python')
  if (rustPatterns.some((pattern) => pattern.test(body))) return code('rust')
  if (/^(?:[a-zA-Z.][\w.]*[ \t]*<-[ \t]*\S|(?:library|data\.frame|as\.numeric)\s*\()/.test(body))
    return code('r')
  if (typescriptPatterns.some((pattern) => pattern.test(body))) return code('typescript')
  if (javascriptPatterns.some((pattern) => pattern.test(body))) return code('javascript', 'typescript')

  if (resemblesTable(source.length > sample.length ? sample.slice(0, sample.lastIndexOf('\n')) : sample))
    return { kind: 'table', source }
  return null
}

type SlashCommand = { label: string; detail: string; action: CellType | 'ai' | 'upload' }
export const commands: SlashCommand[] = [
  { label: '/sql', detail: 'Requête SQL', action: 'sql' },
  { label: '/python', detail: 'Python', action: 'python' },
  { label: '/js', detail: 'JavaScript', action: 'javascript' },
  { label: '/ts', detail: 'TypeScript', action: 'typescript' },
  { label: '/rust', detail: 'Rust avec Podman', action: 'rust' },
  { label: '/r', detail: 'R avec Podman', action: 'r' },
  { label: '/chart', detail: 'Graphique', action: 'chart' },
  { label: '/data', detail: 'Table de données', action: 'data' },
  { label: '/param', detail: 'Paramètre', action: 'parameter' },
  { label: '/md', detail: 'Note Markdown', action: 'markdown' },
  { label: '/ai', detail: 'Assistant', action: 'ai' },
  { label: '/import', detail: 'Importer un tableau ou une image', action: 'upload' },
]

export function matchingCommands(prefix: string, type: CellType, hasTextAfter: boolean) {
  if (!/^\/[a-z]*$/i.test(prefix) || (hasTextAfter && type !== 'markdown')) return []
  const query = prefix.toLowerCase()
  const matches = commands.filter(
    ({ label, action }) =>
      label.startsWith(query) &&
      (!hasTextAfter || action === 'markdown' || cellLanguages.some((language) => language === action)),
  )
  // La saisie de /r doit pouvoir être validée par Entrée même si /rust est proposé.
  const exact = matches.findIndex(({ label }) => label === query)
  if (exact > 0) matches.unshift(...matches.splice(exact, 1))
  return matches
}

export function referenceCandidates(doc: Notebook, cell: Cell) {
  if (['data', 'parameter', 'chart'].includes(cell.type)) return []
  const excluded = new Set(affectedCells(doc, cell.id))
  return doc.cells.filter(
    (candidate) =>
      candidate.type !== 'markdown' &&
      !excluded.has(candidate.id) &&
      (!candidate.parquet || cell.type === 'sql' || cell.type === 'python'),
  )
}

export function referenceText(type: CellType, target: Cell) {
  if (type === 'markdown') return '{{' + target.name + '}}'
  if (type === 'rust') return 'inputs[' + JSON.stringify(target.name) + ']'
  if (type === 'sql') {
    const table = sqlIdentifier(target.name)
    return target.type === 'parameter' ? '(SELECT value FROM ' + table + ')' : table
  }
  return target.name
}

// Le dialecte de CodeMirror n'inclut pas tous les mots-clés SQLite récents.
const reserved = new Set([
  ...(SQLite.spec.keywords ?? '').toLowerCase().split(/\s+/),
  ...'exclude explain false filter following generated groups materialized null others over partition preceding range returning ties true unbounded window'.split(
    ' ',
  ),
])

export function sqlIdentifier(name: string) {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !reserved.has(name.toLowerCase())) return name
  return '"' + name.replaceAll('"', '""') + '"'
}

// Comme le moteur SQLite, prendre l'union des clés de toutes les lignes.
// Les résultats sont remplacés à chaque calcul. On ne parcourt chaque tableau
// qu'une seule fois, sans retenir en mémoire les données des anciens calculs.
const schemas = new WeakMap<unknown[], string[] | null>()

export function tableColumns(output?: Output): string[] | null {
  if (!output || output.stale || output.error || !Array.isArray(output.value)) return null
  const rows: unknown[] = output.value
  const known = schemas.get(rows)
  if (known !== undefined) return known
  const columns = new Set<string>()
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      schemas.set(rows, null)
      return null
    }
    for (const key of Object.keys(row)) {
      if (key && !key.includes('\0')) columns.add(key)
    }
  }
  const result = [...columns]
  schemas.set(rows, result)
  return result
}

// Une cellule liée par fonction ne transmet plus sa valeur. Pour Rust, conserver
// aussi le préfixe du premier appel quand la cellule a été renommée.
export function functionAliases(doc: Notebook, cell: Cell) {
  const bindings = cell.bindings ?? []
  const variables = new Set(cell.dependsOn)
  const namespaces = new Map<string, string>()
  const occupied = new Set<string>()
  for (const { cellId, alias } of bindings) {
    variables.delete(cellId)
    const [identifier, member] = alias.split('.')
    occupied.add(identifier)
    if (member) namespaces.set(cellId, identifier)
  }
  const owners = new Map<string, string>()
  const cellNames = new Set<string>()
  for (const input of doc.cells) {
    cellNames.add(input.name)
    if (variables.has(input.id)) owners.set(input.name, input.id)
  }
  return (target: Cell, name: string) => {
    const taken = (alias: string) =>
      occupied.has(alias) || (owners.has(alias) && owners.get(alias) !== target.id)
    if (target.type === 'rust') {
      let prefix = namespaces.get(target.id)
      if (!prefix) {
        prefix = target.name
        for (let i = 2; taken(prefix) || (prefix !== target.name && cellNames.has(prefix)); i++) {
          const suffix = '_' + i
          prefix = target.name.slice(0, 64 - suffix.length) + suffix
        }
        namespaces.set(target.id, prefix)
      }
      return prefix + '.' + name
    }
    const known = bindings.find((item) => item.cellId === target.id && item.name === name)
    if (known) return known.alias
    if (!taken(name)) return name
    const base = target.name + '_' + name
    let alias = base
    for (let i = 2; taken(alias); i++) alias = base + '_' + i
    return alias
  }
}
