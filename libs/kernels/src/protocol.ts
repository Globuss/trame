import {
  type KernelLanguage,
  type CallSummary,
  type PublishedFunction,
  type ResolvedFunction,
  type PythonBindingGroup,
  isPythonAlias,
  isPythonFunctionName,
  MAX_INPUTS,
  MAX_LOG,
  MAX_PYTHON_FUNCTIONS,
  MAX_RESULT,
  MAX_SOURCE,
} from '@trame/execution-contract'

export type { KernelLanguage }
export { MAX_LOG, MAX_RESULT }
export type KernelInputs = Record<string, unknown>
export type FunctionDescriptor = PublishedFunction
export type FunctionBinding = ResolvedFunction
export type FunctionGroup = PythonBindingGroup
export interface KernelResult {
  value: unknown
  stdout: string
  functions?: FunctionDescriptor[]
  calls?: CallSummary[]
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

const encoder = new TextEncoder()
function checkSize(text: string, bytes: number, message: string): void {
  if (text.length > bytes || encoder.encode(text).length > bytes) throw new Error(message)
}

// Une source par cellule lors de la copie structurée vers le worker, même
// lorsqu'une cellule fournit plusieurs dizaines de fonctions.
export function groupBindings(bindings: FunctionBinding[], inputs: KernelInputs): FunctionGroup[] {
  if (bindings.length > MAX_PYTHON_FUNCTIONS)
    throw new Error('Limitez les liaisons à ' + MAX_PYTHON_FUNCTIONS + ' fonctions Python.')
  const sources = new Map<string, FunctionGroup>()
  const aliases = new Set(Object.keys(inputs))
  let bytes = 0
  for (const { alias, name, cellId, source, language } of bindings) {
    if (language !== 'python') throw new Error('Une liaison Python est attendue.')
    if (!isPythonFunctionName(name) || !isPythonAlias(alias))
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
