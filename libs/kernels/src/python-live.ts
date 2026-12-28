import { readPythonManifest, type LivePythonBinding } from '@trame/execution-contract'
import type { PyodideAPI } from 'pyodide'
import liveSource from './live.py?raw'
import { guardedBridge } from './python-bridge'

// La classe et ses références restent hors du dictionnaire des cellules Python.
export function publishLiveFunctions(py: PyodideAPI) {
  if (!py.globals.has('_trame_live')) {
    py.globals.set('_trame_module', liveSource)
    py.runPython(`
def _install_live(source):
    private = {}
    exec(source, private)
    return private["LiveFunctions"]()
_trame_live = _install_live(globals().pop("_trame_module"))
`)
  }
  const publication = crypto.randomUUID()
  py.globals.set('_trame_publication', publication)
  const data = py.runPython(
    'json.dumps(_trame_live.describe(_source, _scope, globals().pop("_trame_publication")))',
  )
  const functions = readPythonManifest(JSON.parse(data))
  return functions?.length ? { functions, publication } : undefined
}

export function createLivePythonBridge(py: PyodideAPI | undefined, bindings: LivePythonBinding[]) {
  if (!py?.globals.has('_trame_live'))
    throw new Error('La session Python a été réinitialisée. Relancez les cellules Python liées.')
  py.globals.set('_trame_bindings', JSON.stringify(bindings))
  const dispatch = py.runPython(`
def _prepare_live(live, bindings):
    aliases = {item["alias"]: (item["publication"], item["name"]) for item in bindings}
    def _invoke(alias, args):
        publication, name = aliases[alias]
        values = json.loads(args)
        if type(values) is not list:
            raise TypeError("Liste d’arguments JSON attendue.")
        output = _Output()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            value = live.invoke(publication, name, values)
            return json.dumps(value, ensure_ascii=False, allow_nan=False, default=_json_value, separators=(",", ":"))
    return _invoke
_prepare_live(_trame_live, json.loads(globals().pop("_trame_bindings")))
`)
  return guardedBridge(
    bindings.map((item) => item.alias),
    dispatch,
  )
}
