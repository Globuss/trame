import type { PyodideAPI } from 'pyodide'
import type { KernelInputs, KernelResult } from './protocol'
import { MAX_LOG } from './protocol'
import { describeFunctions } from './python-bridge'
import { publishLiveFunctions } from './python-live'
import { loadImportedPackages, restrictPythonFetch } from './python-packages'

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

  restrictPythonFetch(py, indexURL)
  for (const key of [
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
  await loadImportedPackages(py, source)
  const encoded = py.runPython(`
import contextlib, io, json, sys
from pyodide.code import eval_code
sys.modules["pyodide_js"] = None

class _Output(io.StringIO):
    def write(self, text):
        if self.tell() + len(text) > _max_log:
            raise ValueError("Affichage trop long (64 Kio maximum).")
        return super().write(text)

def _json_value(value):
    # Ne jamais importer un paquet pour sérialiser un résultat ordinaire.
    np, pd = sys.modules.get('numpy'), sys.modules.get('pandas')
    if pd is not None:
        if value is pd.NA or value is pd.NaT:
            return None
        if isinstance(value, pd.DataFrame):
            if not value.columns.is_unique or not all(isinstance(k, str) for k in value.columns):
                raise ValueError("Utilisez des noms de colonnes textuels et distincts pour le DataFrame.")
            return value.astype(object).where(value.notna(), None).to_dict(orient="records")
        if isinstance(value, pd.Series):
            return value.astype(object).where(value.notna(), None).to_list()
        if isinstance(value, pd.Timestamp):
            return value.isoformat()
    if np is not None:
        if isinstance(value, np.ndarray):
            return value.tolist()
        if isinstance(value, (np.bool_, np.integer, np.floating)):
            return value.item()
    raise TypeError(f"Le résultat {type(value).__name__} doit être compatible avec JSON.")

def _run_cell(workspace, inputs):
    output = _Output()
    absent = object()
    shadowed = {key: workspace.get(key, absent) for key in inputs}
    workspace.update(inputs)
    try:
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            result = eval_code(_source, globals=workspace, filename="cellule.py")
        return json.dumps({"value": result, "stdout": output.getvalue()}, ensure_ascii=False, allow_nan=False, default=_json_value)
    finally:
        for key, previous in shadowed.items():
            if previous is absent:
                workspace.pop(key, None)
            else:
                workspace[key] = previous

if not _interactive:
    globals().pop("_workspace", None)
    globals().pop("_trame_live", None)
_scope = globals().setdefault("_workspace", {"__name__": "__main__"}) if _interactive else {"__name__": "__main__"}
_run_cell(_scope, json.loads(_inputs))
`)
  const result: KernelResult = JSON.parse(encoded)
  if (/^def\s/m.test(source)) {
    if (interactive) return { ...result, ...publishLiveFunctions(py) }
    const functions = describeFunctions(py)
    if (functions.length) result.functions = functions
  }
  return result
}
