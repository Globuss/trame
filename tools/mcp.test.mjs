import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'

const json = JSON.stringify({
  schemaVersion: 1,
  title: 'confidentiel',
  id: 'secret',
  updatedAt: '2026-03-01T12:00:00Z',
  cells: [
    {
      id: 'source_privee',
      name: 'donnees_privees',
      type: 'data',
      source: '[{"code":"secret"}]',
      dependsOn: [],
    },
    {
      id: 'prive',
      name: 'script_secret',
      type: 'javascript',
      source: 'throw Error("confidentiel")',
      dependsOn: ['source_privee'],
    },
  ],
})
const init = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' },
    },
  },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
]
function launch(files, rpc = []) {
  const input =
    rpc.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') + '\n'
  return spawnSync(process.execPath, [join(import.meta.dirname, 'mcp.mjs'), ...files], {
    input,
    encoding: 'utf8',
    timeout: 5000,
  })
}
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'trame-mcp-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'secret.trame.json')
  writeFileSync(file, json)
  return file
}

test('stdio négocie MCP, expose uniquement une structure numérotée, sans modifier le fichier', (t) => {
  const file = setup(t)
  const { status, stdout, stderr } = launch(
    [file],
    [
      ...init,
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 'graph',
        method: 'tools/call',
        params: { name: 'trame_structure', arguments: {} },
      },
      { jsonrpc: '2.0', id: 4, method: 'ping' },
    ],
  )
  assert.equal(status, 0)
  assert.equal(stderr, '')
  assert.doesNotMatch(stdout, /secret|prive|confidentiel|throw|trame\.json/)
  const messages = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.equal(messages.length, 4)
  const [hello, list, graph, pong] = messages
  assert.equal(hello.result.protocolVersion, '2025-06-18')
  assert.equal(list.result.tools.length, 1)
  assert.equal(list.result.tools[0].annotations.readOnlyHint, true)
  assert.equal(graph.id, 'graph')
  assert.deepEqual(JSON.parse(graph.result.content[0].text), {
    cells: [
      { number: 1, type: 'data', dependsOn: [] },
      { number: 2, type: 'javascript', dependsOn: [1] },
    ],
  })
  assert.deepEqual(pong.result, {})
  assert.equal(readFileSync(file, 'utf8'), json)
})

test('un client stdio découvre puis appelle l’outil avant de fermer son flux', async (t) => {
  const file = setup(t)
  const server = spawn(process.execPath, [join(import.meta.dirname, 'mcp.mjs'), file], {
    timeout: 5000,
  })
  t.after(() => server.kill())
  const closed = once(server, 'close')
  const responses = createInterface({ input: server.stdout })[Symbol.asyncIterator]()
  let errors = ''
  server.stderr.on('data', (data) => {
    errors += data
  })
  async function request(id, method, params) {
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\r\n')
    const line = await responses.next()
    assert.ok(!line.done)
    assert.doesNotMatch(line.value, /secret|prive|confidentiel|throw|trame\.json/)
    const response = JSON.parse(line.value)
    assert.equal(response.jsonrpc, '2.0')
    assert.equal(response.id, id)
    assert.equal(response.error, undefined)
    return response.result
  }

  const hello = await request(0, 'initialize', {
    protocolVersion: '2025-11-25',
    capabilities: { roots: { listChanged: true } },
    clientInfo: { name: 'client de vérification', version: '1.0' },
  })
  assert.equal(hello.protocolVersion, '2025-11-25')
  assert.deepEqual(hello.capabilities, { tools: {} })
  server.stdin.write(JSON.stringify(init[1]) + '\n')
  const { tools } = await request(1, 'tools/list', {})
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['trame_structure'],
  )
  const { name, inputSchema } = tools[0]
  assert.deepEqual(inputSchema, { type: 'object', properties: {}, additionalProperties: false })

  // Le processus sert uniquement l’instantané du lancement, même si le fichier change.
  writeFileSync(file, JSON.stringify({ ...JSON.parse(json), cells: [] }))
  const { content } = await request('appel', 'tools/call', { name, _meta: { progressToken: 1 } })
  assert.equal(content[0].type, 'text')
  assert.deepEqual(JSON.parse(content[0].text).cells[1].dependsOn, [1])
  assert.deepEqual(await request(2, 'ping'), {})
  server.stdin.end()
  assert.deepEqual(await closed, [0, null])
  assert.equal((await responses.next()).done, true)
  assert.equal(errors, '')
})

test('une initialisation incomplète ne débloque pas les outils et reste récupérable', (t) => {
  const hello = { ...init[0], params: { ...init[0].params, protocolVersion: 'inconnue' } }
  const { status, stdout, stderr } = launch(
    [setup(t)],
    [
      { ...hello, id: 0, params: { protocolVersion: '2025-11-25' } },
      hello,
      { ...init[1], params: null },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      init[1],
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
    ],
  )
  assert.equal(status, 0)
  assert.equal(stderr, '')
  const messages = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    messages.map((message) => message.id),
    [0, 1, 2, 3],
  )
  assert.equal(messages[0].error.code, -32602)
  assert.equal(messages[1].result.protocolVersion, '2025-11-25')
  assert.equal(messages[2].error.code, -32002)
  assert.equal(messages[3].result.tools.length, 1)
})

test('aucune ouverture par RPC, lecture de code ou écriture, même après initialisation', (t) => {
  const file = setup(t)
  const { stdout, status } = launch(
    [file],
    [
      '{',
      { jsonrpc: '2.0', id: 0, method: 'tools/list' },
      ...init,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'trame_structure', arguments: { path: file } },
      },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'trame_structure', arguments: { source: true } },
      },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'write' } },
      { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'file://secret' } },
    ],
  )
  assert.equal(status, 0)
  assert.doesNotMatch(stdout, /secret|prive|confidentiel/)
  const messages = stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
  assert.deepEqual(
    messages.map((x) => x.error?.code),
    [-32700, -32002, undefined, -32602, -32602, -32602, -32601],
  )
})

test('exige un seul carnet ordinaire valide, de taille bornée, sans divulguer son chemin', (t) => {
  const file = setup(t)
  const link = file + '.lien.trame.json'
  symlinkSync(file, link)
  function reject(args) {
    const { status, stdout, stderr } = launch(args, init)
    assert.equal(status, 1)
    assert.equal(stdout, '')
    assert.doesNotMatch(stderr, /secret|prive|confidentiel/)
  }
  reject([])
  reject([file, file])
  reject([link])
  writeFileSync(file, 'secret')
  reject([file])
  truncateSync(file, 8 * 1024 * 1024 + 1)
  reject([file])
})
