import { readPythonManifest } from '@trame/execution-contract'
import type { PyodideAPI } from 'pyodide'
import declarations from './standalone.py?raw'
import { MAX_RESULT, type FunctionGroup, type FunctionDescriptor } from './protocol'

const setup = 'import sys\nsys.modules["pyodide_js"] = None\n' + declarations
const encoder = new TextEncoder()

export function describeFunctions(py: PyodideAPI): FunctionDescriptor[] {
  const data = py.runPython(setup + '\njson.dumps(describe(_source, _scope, json.loads(_inputs)))')
  return readPythonManifest(JSON.parse(data)) ?? []
}

export interface PythonBridge {
  aliases: string[]
  invoke(alias: string, args: string): string
  dispose(): void
}

export function createPythonBridge(py: PyodideAPI, groups: FunctionGroup[]): PythonBridge {
  py.globals.set('_trame_payload', JSON.stringify(groups))
  const dispatch = py.runPython(
    setup +
      `
def _prepare(groups):
    functions = prepare(groups)
    def _invoke(alias, args):
        values = json.loads(args)
        if type(values) is not list:
            raise TypeError("Liste d’arguments JSON attendue.")
        value = functions[alias](*values)
        return json.dumps(value, ensure_ascii=False, allow_nan=False)
    return _invoke
_prepare(json.loads(globals().pop("_trame_payload")))
`,
  )
  return guardedBridge(
    groups.flatMap((group) => Object.keys(group.names)),
    dispatch,
  )
}

type Dispatch = ((alias: string, args: string) => string) & { destroy(): void }

// Les appels autonomes et interactifs partagent les plafonds et la révocation.
export function guardedBridge(aliases: string[], dispatch: Dispatch): PythonBridge {
  let active = true
  return {
    aliases,
    invoke(alias, args) {
      if (!active) throw new Error('Cette liaison Python a expiré. Liez à nouveau la cellule.')
      if (args.length > MAX_RESULT || encoder.encode(args).length > MAX_RESULT)
        throw new Error('Arguments Python trop volumineux (2 Mio maximum).')
      try {
        const value: string = dispatch(alias, args)
        if (value.length > MAX_RESULT || encoder.encode(value).length > MAX_RESULT)
          throw new Error('Résultat Python trop volumineux (2 Mio maximum).')
        return value
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        throw new Error(
          'Erreur dans la fonction Python « ' +
            alias +
            ' ». ' +
            text.trim().split('\n').at(-1)?.slice(-1024),
        )
      }
    },
    dispose() {
      if (!active) return
      active = false
      dispatch.destroy()
    },
  }
}
