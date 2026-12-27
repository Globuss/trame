import { validateResult } from './protocol'
import type { KernelRequest, KernelResponse, KernelResult } from './protocol'
let py: import('pyodide').PyodideAPI | undefined
let db: import('sql.js').Database | undefined
let js: import('quickjs-emscripten-core').QuickJSContext | undefined

async function execute(request: KernelRequest): Promise<KernelResult> {
  const { language, source, inputs } = request
  switch (language) {
    case 'duckdb': {
      const { runDuckDB } = await import('./duckdb')
      return runDuckDB(source, inputs, request.files)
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
      if (request.interactive) js ??= await createSandbox()
      if (request.bindings?.length) {
        const { loadLocalPython } = await import('./python')
        const { createPythonBridge } = await import('./python-bridge')
        py ??= await loadLocalPython()
        const bridge = createPythonBridge(py, request.bindings)
        try {
          return await runJavaScript(source, inputs, language, js, bridge)
        } finally {
          bridge.dispose()
        }
      }
      return runJavaScript(source, inputs, language, js)
    }
    default:
      throw new Error('Langage de cellule inconnu.')
  }
}

self.onmessage = async (event: MessageEvent<KernelRequest>) => {
  let response: KernelResponse
  try {
    response = { result: validateResult(await execute(event.data)) }
  } catch (error) {
    response = { error: String(error instanceof Error ? error.message : error).slice(-4096) }
  }
  self.postMessage(response)
}
