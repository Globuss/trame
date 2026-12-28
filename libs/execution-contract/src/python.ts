import type { PublishedFunction } from './functions'
import { isPythonFunctionName } from './identifiers'

export type PythonBindingGroup = { source: string; names: Record<string, string> }
export type LivePythonBinding = { alias: string; name: string; publication: string }
export type PythonSessionLink = { id: string; bindings: LivePythonBinding[] }
export type PythonFunction = PublishedFunction
export const MAX_PYTHON_FUNCTIONS = 64

// Même vocabulaire que _annotation dans standalone.py. Les valeurs par défaut
// restent dans la signature affichée et ne font jamais partie des types.
const annotation =
  /^(?=\(*[a-zN.)])(?:(?:bool|dict|float|int|list|set|str|tuple|None)\b|\.\.\.|[\[\](), |])+$/
function validAnnotation(type: unknown): type is string {
  return typeof type === 'string' && type.length <= 512 && annotation.test(type)
}

function validTypes(fn: PythonFunction) {
  const { params, returns, signature } = fn
  if (!Object.hasOwn(fn, 'params') && !Object.hasOwn(fn, 'returns')) return Object.keys(fn).length === 3
  if (
    Object.keys(fn).length !== 5 ||
    !Array.isArray(params) ||
    // Au minimum une lettre par argument et les séparateurs de la signature.
    params.length * 3 > signature.length ||
    (returns !== 'unknown' && (!validAnnotation(returns) || !signature.endsWith(' -> ' + returns)))
  )
    return false
  let cursor = 0
  for (const type of params) {
    if (type === 'unknown') continue
    if (!validAnnotation(type)) return false
    const position = signature.indexOf(': ' + type, cursor)
    if (position === -1) return false
    cursor = position + 2 + type.length
  }
  return cursor > 0 || returns !== 'unknown'
}

// Les producteurs Python ne connaissent pas les mots réservés de JavaScript.
// Valider la liste complète avant d'écarter les noms non exportables.
export function readPythonManifest(value: unknown): PythonFunction[] | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_PYTHON_FUNCTIONS) return
  const names = new Set<string>()
  const available: PythonFunction[] = []
  for (const fn of value) {
    if (
      !fn ||
      typeof fn !== 'object' ||
      Array.isArray(fn) ||
      typeof fn.name !== 'string' ||
      !/^[a-z][A-Za-z0-9_]{0,63}$/.test(fn.name) ||
      names.has(fn.name) ||
      typeof fn.signature !== 'string' ||
      !fn.signature.startsWith(fn.name + '(') ||
      fn.signature.length > 512 ||
      typeof fn.documentation !== 'string' ||
      fn.documentation.length > 512 ||
      !validTypes(fn)
    )
      return
    names.add(fn.name)
    if (isPythonFunctionName(fn.name)) available.push(fn)
  }
  return available
}

export function isPythonManifest(value: unknown): value is PythonFunction[] {
  return Array.isArray(value) && readPythonManifest(value)?.length === value.length
}
