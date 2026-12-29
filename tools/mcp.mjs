import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { once } from 'node:events'
import { require as load } from 'tsx/cjs/api'

const { parseNotebook } = load('../libs/domain/src/index.ts', import.meta.url)
const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const tool = {
  name: 'trame_structure',
  description:
    'Lire les types et les dépendances des cellules numérotées du carnet choisi au lancement. Aucun nom, code ou contenu.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
}

// Le chemin vient exclusivement de la ligne de commande. Le processus ouvre une seule fois
// le fichier choisi et ne conserve pour ses réponses que la projection anonyme du graphe.
function snapshot(file) {
  if (!file?.endsWith('.trame.json') || !lstatSync(file).isFile()) throw new Error()
  const descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(descriptor)
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error()
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < stat.size) {
      const count = readSync(descriptor, bytes, offset, stat.size - offset)
      if (!count) throw new Error()
      offset += count
    }
    const { cells } = parseNotebook(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const numbers = new Map(cells.map((cell, i) => [cell.id, i + 1]))
    return JSON.stringify({
      cells: cells.map((cell, i) => ({
        number: i + 1,
        type: cell.type,
        dependsOn: cell.dependsOn.map((id) => numbers.get(id)),
      })),
    })
  } finally {
    closeSync(descriptor)
  }
}

function failure(id, code, message) {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function record(item) {
  return item !== null && typeof item === 'object' && !Array.isArray(item)
}

function validParams(params) {
  return record(params) && (params._meta === undefined || record(params._meta))
}

function protocol(text) {
  let phase = 'start'
  return (line) => {
    let rpc
    try {
      rpc = JSON.parse(line)
    } catch {
      return failure(null, -32700, 'JSON invalide.')
    }
    if (!record(rpc) || rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return failure(null, -32600, 'Requête invalide.')
    }
    const { id, method, params = {} } = rpc
    if (!Object.hasOwn(rpc, 'id')) {
      if (method === 'notifications/initialized' && phase === 'starting' && validParams(params))
        phase = 'ready'
      return
    }
    if (typeof id !== 'string' && !Number.isSafeInteger(id))
      return failure(null, -32600, 'Identifiant invalide.')
    const ok = (result) => ({ jsonrpc: '2.0', id, result })
    const invalid = () => failure(id, -32602, 'Paramètres invalides.')
    if (!validParams(params)) return invalid()
    if (method === 'ping') return ok({})
    if (method === 'initialize') {
      const { protocolVersion, capabilities, clientInfo } = params
      if (
        phase !== 'start' ||
        typeof protocolVersion !== 'string' ||
        !record(capabilities) ||
        !record(clientInfo) ||
        typeof clientInfo.name !== 'string' ||
        typeof clientInfo.version !== 'string'
      )
        return invalid()
      phase = 'starting'
      return ok({
        protocolVersion: versions.includes(protocolVersion) ? protocolVersion : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'trame', version: '0.1.0' },
      })
    }
    if (phase !== 'ready') return failure(id, -32002, 'Initialisation requise.')
    if (method === 'tools/list') return ok({ tools: [tool] })
    if (method === 'tools/call') {
      const args = params.arguments === undefined ? {} : params.arguments
      if (
        params.name !== tool.name ||
        !record(args) ||
        Object.keys(args).length ||
        Object.keys(params).some((k) => !['name', 'arguments', '_meta'].includes(k))
      )
        return invalid()
      return ok({ content: [{ type: 'text', text }] })
    }
    return failure(id, -32601, 'Méthode inconnue.')
  }
}

async function serve(respond) {
  process.stdin.setEncoding('utf8')
  let pending = ''
  for await (const chunk of process.stdin) {
    pending += chunk
    let end
    while ((end = pending.indexOf('\n')) >= 0) {
      if (end > 65_536) throw new Error()
      const response = respond(pending.slice(0, end))
      pending = pending.slice(end + 1)
      if (response && !process.stdout.write(JSON.stringify(response) + '\n'))
        await once(process.stdout, 'drain')
    }
    if (pending.length > 65_536) throw new Error()
  }
}

try {
  if (process.argv.length !== 3) throw new Error()
  await serve(protocol(snapshot(process.argv[2])))
} catch {
  // Les erreurs du système de fichiers et du parseur peuvent contenir des données privées.
  console.error('Trame MCP indisponible. Vérifiez le fichier .trame.json et le flux stdio.')
  process.exitCode = 1
}
