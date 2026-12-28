import { isPythonFunctionName } from './identifiers'

export type PythonBindingGroup = { source: string; names: Record<string, string> }
export type PythonFunction = { name: string; signature: string; documentation: string }
export const MAX_PYTHON_FUNCTIONS = 64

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
      Object.keys(fn).length !== 3 ||
      typeof fn.name !== 'string' ||
      !/^[a-z][A-Za-z0-9_]{0,63}$/.test(fn.name) ||
      names.has(fn.name) ||
      typeof fn.signature !== 'string' ||
      !fn.signature.startsWith(fn.name + '(') ||
      fn.signature.length > 512 ||
      typeof fn.documentation !== 'string' ||
      fn.documentation.length > 512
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
