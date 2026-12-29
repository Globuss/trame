import { validateResult } from './protocol'
import type { KernelRequest, KernelResponse, KernelResult } from './protocol'
import type { QuickJSContext } from 'quickjs-emscripten-core'
import type { PythonBridge } from './python-bridge'

let py: import('pyodide').PyodideAPI | undefined
let db: import('sql.js').Database | undefined
const contexts: Partial<Record<'javascript' | 'typescript', QuickJSContext>> = {}

async function linkPython(request: KernelRequest): Promise<PythonBridge | undefined> {
  if (request.live?.length) {
    const { createLivePythonBridge } = await import('./python-live')
    return createLivePythonBridge(py, request.live)
  }
  if (!request.bindings?.length) return
  const { loadLocalPython } = await import('./python')
  const { createPythonBridge } = await import('./python-bridge')
  py ??= await loadLocalPython()
  return createPythonBridge(py, request.bindings)
}

async function execute(request: KernelRequest): Promise<KernelResult> {
  const { language, source, inputs } = request
  switch (language) {
    case 'duckdb': {
      const { runDuckDB } = await import('./duckdb')
      return runDuckDB(source, inputs, request.files, request.allowPreview)
    }
    case 'python': {
      const { runPython, loadLocalPython } = await import('./python')
      if (request.interactive) py ??= await loadLocalPython()
      return runPython(source, inputs, py, request.interactive)
    }
    case 'sql': {
      const { runSql, createDatabase } = await import('./sql')
      const path = '/kernels/sql/sql-wasm.wasm'
      if (request.interactive) db ??= await createDatabase(path)
      return runSql(source, inputs, path, db)
    }
    case 'javascript':
    case 'typescript': {
      const { runJavaScript, createSandbox } = await import('./javascript')
      if (request.interactive) contexts[language] ??= await createSandbox()
      const bridge = await linkPython(request)
      try {
        return await runJavaScript(source, inputs, language, contexts[language], bridge)
      } finally {
        bridge?.dispose()
      }
    }
    default:
      throw new Error('Langage de cellule inconnu.')
  }
}

// Une erreur de script ne doit pas faire perdre les variables des autres
// langages. En cas d’échec du nettoyage, le parent terminera le worker entier.
function resetLanguage({ interactive, language }: KernelRequest) {
  if (!interactive) return false
  try {
    if (language === 'javascript' || language === 'typescript') {
      contexts[language]?.dispose()
      delete contexts[language]
      return true
    }
    if (language === 'python' && py) {
      py.runPython(`
for _key in ("_workspace", "_scope", "_trame_live", "_source", "_inputs"):
    globals().pop(_key, None)
`)
      return true
    }
  } catch {
    return false
  }
  return false
}

self.onmessage = async (event: MessageEvent<KernelRequest>) => {
  let response: KernelResponse
  try {
    response = { result: validateResult(await execute(event.data)) }
  } catch (error) {
    response = {
      error: String(error instanceof Error ? error.message : error).slice(-4096),
      ...(resetLanguage(event.data) && { languageReset: true }),
    }
  }
  self.postMessage(response)
}
