import type { PyodideAPI } from 'pyodide'
import type { KernelInputs, KernelResult } from './protocol'
import { MAX_LOG } from './protocol'
import { describeFunctions } from './python-bridge'

export async function loadLocalPython(): Promise<PyodideAPI> {
  const indexURL = new URL('/kernels/python/', self.location.href).href
  const url = indexURL + 'pyodide.mjs'
  const { loadPyodide } = (await import(/* @vite-ignore */ url)) as typeof import('pyodide')
  const py = await loadPyodide({
    indexURL,
    packageBaseUrl: indexURL,
    cdnUrl: indexURL,
    jsglobals: Object.create(null),
  })

  // Le moteur est prêt. Ce worker ne télécharge aucun paquet à la demande.
  for (const key of [
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'WebTransport',
    'Worker',
    'SharedWorker',
    'importScripts',
    'BroadcastChannel',
    'indexedDB',
    'caches',
  ]) {
    Object.defineProperty(self, key, { value: undefined, configurable: false, writable: false })
  }
  return py
}

export async function runPython(
  source: string,
  inputs: KernelInputs,
  runtime?: PyodideAPI,
  interactive = false,
): Promise<KernelResult> {
  const py = runtime ?? (await loadLocalPython())
  // Les entrées et le source passent comme des chaînes, jamais comme fragments de programme.
  py.globals.set('_source', source)
  py.globals.set('_inputs', JSON.stringify(inputs))
  py.globals.set('_max_log', MAX_LOG)
  py.globals.set('_interactive', interactive)
  const encoded = py.runPython(`
import contextlib, io, json, sys
from pyodide.code import eval_code
sys.modules["pyodide_js"] = None

class _Output(io.StringIO):
    def write(self, text):
        if self.tell() + len(text) > _max_log:
            raise ValueError("Affichage trop long (64 Kio maximum).")
        return super().write(text)

def _run_cell(workspace, inputs):
    output = _Output()
    absent = object()
    shadowed = {key: workspace.get(key, absent) for key in inputs}
    workspace.update(inputs)
    try:
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            result = eval_code(_source, globals=workspace, filename="cellule.py")
        return json.dumps({"value": result, "stdout": output.getvalue()}, ensure_ascii=False, allow_nan=False)
    finally:
        for key, previous in shadowed.items():
            if previous is absent:
                workspace.pop(key, None)
            else:
                workspace[key] = previous

if not _interactive:
    globals().pop("_workspace", None)
_scope = globals().setdefault("_workspace", {"__name__": "__main__"}) if _interactive else {"__name__": "__main__"}
_run_cell(_scope, json.loads(_inputs))
`)
  const result: KernelResult = JSON.parse(encoded)
  if (/^def\s/m.test(source)) {
    const functions = describeFunctions(py)
    if (functions.length) result.functions = functions
  }
  return result
}
