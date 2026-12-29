import {
  type KernelLanguage,
  type CallSummary,
  type PublishedFunction,
  type ResolvedFunction,
  type LivePythonBinding,
  type PythonBindingGroup,
  type TableSchema,
  type TableTransfer,
  isPythonAlias,
  isPythonFunctionName,
  isSessionId,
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
  /** La valeur sert uniquement à l’affichage. Le consommateur SQL doit relire la requête. */
  truncated?: true
  schema?: TableSchema
  transfer?: TableTransfer
  functions?: FunctionDescriptor[]
  publication?: string
  calls?: CallSummary[]
}

export interface KernelRequest {
  interactive?: boolean
  language: KernelLanguage
  source: string
  inputs: KernelInputs
  bindings?: FunctionGroup[]
  live?: LivePythonBinding[]
  files?: Record<string, File>
  allowPreview?: boolean
}

export type KernelResponse = { result: KernelResult } | { error: string; languageReset?: true }

const encoder = new TextEncoder()
function checkSize(text: string, bytes: number, message: string): void {
  if (text.length > bytes || encoder.encode(text).length > bytes) throw new Error(message)
}

function validateBindings(bindings: FunctionBinding[], inputs: KernelInputs) {
  if (bindings.length > MAX_PYTHON_FUNCTIONS)
    throw new Error('Limitez les liaisons à ' + MAX_PYTHON_FUNCTIONS + ' fonctions Python.')
  const aliases = new Set(Object.keys(inputs))
  for (const { alias, name, cellId, language } of bindings) {
    if (language !== 'python') throw new Error('Une liaison Python est attendue.')
    if (!cellId || cellId.length > 128) throw new Error('Source de fonction Python incohérente.')
    if (!isPythonFunctionName(name) || !isPythonAlias(alias))
      throw new Error('Nom ou alias de fonction Python invalide.')
    if (aliases.has(alias)) throw new Error('Plusieurs entrées utilisent le nom « ' + alias + ' ».')
    aliases.add(alias)
  }
}

// La session connaît déjà ces fonctions. Ni code ni variables Python ne transitent.
export function livePythonBindings(
  bindings: FunctionBinding[],
  inputs: KernelInputs,
): LivePythonBinding[] {
  validateBindings(bindings, inputs)
  const cells = new Map<string, string>()
  return bindings.map(({ alias, name, cellId, publication }) => {
    if (!isSessionId(publication))
      throw new Error(
        'La fonction « ' + name + ' » est indisponible. Relancez sa cellule Python en mode interactif.',
      )
    if (cells.has(cellId) && cells.get(cellId) !== publication)
      throw new Error('Versions de fonction Python incompatibles.')
    cells.set(cellId, publication)
    return { alias, name, publication }
  })
}

// Une source par cellule lors de la copie structurée vers le worker, même
// lorsqu'une cellule fournit plusieurs dizaines de fonctions.
export function groupBindings(bindings: FunctionBinding[], inputs: KernelInputs): FunctionGroup[] {
  validateBindings(bindings, inputs)
  const sources = new Map<string, FunctionGroup>()
  let bytes = 0
  for (const { alias, name, cellId, source, publication } of bindings) {
    if (publication !== undefined)
      throw new Error('Cette fonction nécessite la session Python interactive qui l’a publiée.')
    if (sources.has(cellId) && sources.get(cellId)?.source !== source)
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
export function* encodeRequestInputs({
  source,
  inputs,
  bindings,
  live,
  language,
  files,
}: KernelRequest) {
  if (files) {
    if (language !== 'duckdb' && language !== 'python')
      throw new Error('Les fichiers liés nécessitent DuckDB ou Python Jupyter.')
    for (const [name, file] of Object.entries(files)) {
      if (!/^[a-z][a-z0-9_]{0,63}$/.test(name) || Object.hasOwn(inputs, name) || !(file instanceof File))
        throw new Error('Source liée invalide ou en double.')
    }
  }
  checkSize(source, MAX_SOURCE, 'Code trop long (2 Mio maximum).')
  if (bindings?.length || live?.length) {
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
    throw new Error('Dans le navigateur, les fichiers liés nécessitent DuckDB.')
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
