import {
  type KernelLanguage,
  MAX_INPUTS,
  MAX_LOG,
  MAX_RESULT,
  MAX_SOURCE,
} from '@trame/execution-contract'

export type { KernelLanguage }
export { MAX_LOG, MAX_RESULT }
export type KernelInputs = Record<string, unknown>
export interface FunctionDescriptor {
  name: string
  signature: string
  documentation: string
}
export interface FunctionBinding {
  cellId: string
  source: string
  name: string
  alias: string
}
export interface FunctionGroup {
  source: string
  names: Record<string, string>
}
export interface KernelResult {
  value: unknown
  stdout: string
  functions?: FunctionDescriptor[]
}

export interface KernelRequest {
  interactive?: boolean
  language: KernelLanguage
  source: string
  inputs: KernelInputs
  bindings?: FunctionGroup[]
  files?: Record<string, File>
}

export type KernelResponse = { result: KernelResult } | { error: string }

export const MAX_BINDINGS = 64

const reserved = new Set(
  `arguments await break case catch class const continue debugger default delete do else enum
   eval export extends false finally for function if implements import in instanceof interface
   let new null package private protected public return static super switch this throw true try
   typeof var void while with yield console globalThis undefined constructor prototype
   isFinite isNaN parseFloat parseInt decodeURI decodeURIComponent encodeURI encodeURIComponent
   escape unescape document exports module process require self window`.split(/\s+/),
)

export function isFunctionName(name: string) {
  return /^[a-z][A-Za-z0-9_]{0,63}$/.test(name) && !reserved.has(name)
}

const encoder = new TextEncoder()
function checkSize(text: string, bytes: number, message: string): void {
  if (text.length > bytes || encoder.encode(text).length > bytes) throw new Error(message)
}

// Une source par cellule lors de la copie structurée vers le worker, même
// lorsqu'une cellule fournit plusieurs dizaines de fonctions.
export function groupBindings(bindings: FunctionBinding[], inputs: KernelInputs): FunctionGroup[] {
  if (bindings.length > MAX_BINDINGS) throw new Error('Limitez les liaisons à 64 fonctions Python.')
  const sources = new Map<string, FunctionGroup>()
  const aliases = new Set(Object.keys(inputs))
  let bytes = 0
  for (const { alias, name, cellId, source } of bindings) {
    if (!isFunctionName(name) || !/^[a-z][A-Za-z0-9_]{0,159}$/.test(alias) || reserved.has(alias))
      throw new Error('Nom ou alias de fonction Python invalide.')
    if (aliases.has(alias)) throw new Error('Plusieurs entrées utilisent le nom « ' + alias + ' ».')
    aliases.add(alias)
    if (
      !cellId ||
      cellId.length > 128 ||
      (sources.has(cellId) && sources.get(cellId)?.source !== source)
    )
      throw new Error('Source de fonction Python incohérente.')
    if (!sources.has(cellId)) {
      checkSize(source, MAX_SOURCE, 'Source Python trop longue (2 Mio maximum).')
      bytes += encoder.encode(source).length
      if (bytes > MAX_INPUTS) throw new Error('Sources Python trop volumineuses (8 Mio maximum).')
      sources.set(cellId, { source, names: {} })
    }
    sources.get(cellId)!.names[alias] = name
  }
  return [...sources.values()]
}

// Les deux transports appliquent le même budget. HTTP peut réutiliser directement
// les octets déjà mesurés et suspendre le parcours entre deux dépendances.
export function* encodeRequestInputs({ source, inputs, bindings, language, files }: KernelRequest) {
  if (files) {
    if (language !== 'duckdb' && language !== 'python')
      throw new Error('Les fichiers Parquet nécessitent DuckDB ou Python Jupyter.')
    for (const [name, file] of Object.entries(files)) {
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || Object.hasOwn(inputs, name) || !(file instanceof File))
        throw new Error('Source Parquet invalide ou en double.')
    }
  }
  checkSize(source, MAX_SOURCE, 'Code trop long (2 Mio maximum).')
  if (bindings?.length) {
    if (language !== 'javascript' && language !== 'typescript')
      throw new Error('Les fonctions Python sont utilisables en JavaScript ou TypeScript.')
  }
  let bytes = 2 // accolades de l'objet inputs
  for (const [name, value] of Object.entries(inputs)) {
    const json = JSON.stringify(value)
    if (json === undefined) throw new Error(`La cellule « ${name} » ne fournit pas de valeur JSON.`)
    const key = encoder.encode((bytes === 2 ? '' : ',') + JSON.stringify(name) + ':')
    const data = encoder.encode(json)
    bytes += key.length + data.length
    if (bytes > MAX_INPUTS) throw new Error('Entrées trop volumineuses (8 Mio maximum).')
    yield { key, data }
  }
}

export function validateRequest(request: KernelRequest): void {
  if (request.files && request.language !== 'duckdb')
    throw new Error('Dans le navigateur, les fichiers Parquet nécessitent DuckDB.')
  const inputs = encodeRequestInputs(request)
  // Le worker reçoit les objets par postMessage. Valider sans retenir les octets.
  while (!inputs.next().done) continue
}

export function validateResult(result: KernelResult): KernelResult {
  checkSize(result.stdout, MAX_LOG, 'Affichage trop long (64 Kio maximum).')
  checkSize(JSON.stringify(result.value), MAX_RESULT, 'Résultat trop volumineux (2 Mio maximum).')
  if (result.functions)
    checkSize(
      JSON.stringify(result.functions),
      MAX_LOG,
      'Descriptions trop volumineuses (64 Kio maximum).',
    )
  return result
}
