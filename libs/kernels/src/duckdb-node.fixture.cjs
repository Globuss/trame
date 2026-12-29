// Adaptateur de test. L'artefact Node du paquet attend l’API Web Worker.
const { parentPort } = require('node:worker_threads')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer)
require('@duckdb/duckdb-wasm/dist/duckdb-node-eh.worker.cjs')
// Le moteur WASM demande l'extension par XHR synchrone. Seul l'asset local est accepté.
globalThis.XMLHttpRequest = class {
  open(method, url) {
    const root = '/kernels/duckdb/v1.5.4/wasm_eh/'
    const path = ['parquet', 'json']
      .map((name) => root + name + '.duckdb_extension.wasm')
      .find((file) => url === 'https://trame.invalid' + file)
    if (method !== 'GET' || !path) throw new Error('Requête DuckDB inattendue.')
    this.file = resolve(__dirname, '../../../apps/web/public' + path)
  }
  send() {
    this.response = new Uint8Array(readFileSync(this.file)).buffer
    this.status = 200
  }
}
let nextFile = 0
parentPort.on('message', async (data) => {
  if (data.type === 'INSTANTIATE') {
    if (data.data[0] !== '/kernels/duckdb/duckdb-eh.wasm') throw new Error('Binaire DuckDB inattendu.')
    data.data[0] = require.resolve('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm')
  }
  // Node ne propose pas FileReaderSync. Tester le même fichier via le système
  // de fichiers virtuel de DuckDB après validation du protocole navigateur.
  if (data.type === 'REGISTER_FILE_HANDLE') {
    const [name, file, protocol, direct] = data.data
    const match = /^_trame_file_(\d+)\.(parquet|csv|tsv)$/.exec(name)
    if (!match || match[1] !== String(nextFile++) || protocol !== 2 || !direct)
      throw new Error('Accès au fichier lié inattendu.')
    data.type = 'REGISTER_FILE_BUFFER'
    data.data = [name, new Uint8Array(await file.arrayBuffer())]
  }
  globalThis.onmessage({ data })
})
