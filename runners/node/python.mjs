import { readSync, writeSync } from 'node:fs'

const limit = 2 * 1024 * 1024

// Podman livre les lignes en fragments arbitraires. Décoder une fois la ligne
// complète pour ne jamais couper un caractère UTF-8 entre deux lectures.
export function readFrame(maxBytes, initial = false) {
  let bytes = Buffer.allocUnsafe(8192)
  let size = 0
  let multiline = false
  for (;;) {
    if (size === bytes.length) {
      const larger = Buffer.allocUnsafe(Math.min(bytes.length * 2, maxBytes + 1))
      bytes.copy(larger)
      bytes = larger
    }
    const n = readSync(0, bytes, size, bytes.length - size)
    const lf = bytes.subarray(size, size + n).indexOf(10)
    size += n
    const line = lf !== -1 && lf === n - 1
    if (size > maxBytes && !line) throw new Error('Message trop volumineux.')
    if (initial && !multiline && line) {
      // Une requête autonome peut être indentée. Elle reste délimitée par EOF.
      try {
        const data = JSON.parse(
          new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size)),
        )
        if (data && Object.hasOwn(data, 'pythonAliases')) return { data, live: true }
      } catch {
        // Si le JSON est incomplet, attendre la fin de la requête.
      }
    }
    multiline ||= lf !== -1
    if (n && (initial || lf === -1)) continue
    if (!initial && !line) throw new Error('Une seule ligne JSON est attendue.')
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, size))
    return { text, data: JSON.parse(text), live: false }
  }
}

function writeAll(fd, frame) {
  for (let at = 0; at < frame.length;) {
    const n = writeSync(fd, frame, at, frame.length - at)
    if (!n) throw new Error('Canal Python fermé.')
    at += n
  }
}

// Les lectures sur le canal privé peuvent couper une chaîne UTF-8 ou son en-tête.
function exchange(fd, message) {
  const size = Buffer.byteLength(message)
  const frame = Buffer.allocUnsafe(4 + size)
  frame.writeUInt32BE(size)
  frame.write(message, 4)
  writeAll(fd, frame)
  function read(length) {
    const bytes = Buffer.allocUnsafe(length)
    for (let at = 0; at < length;) {
      const n = readSync(fd, bytes, at, length - at)
      if (!n) throw new Error('La fonction Python a interrompu le calcul.')
      at += n
    }
    return bytes
  }
  const length = read(4).readUInt32BE()
  if (!length || length > limit + 64) throw new Error('Réponse Python invalide.')
  return read(length).toString('utf8')
}

function addAlias(names, alias) {
  if (
    typeof alias !== 'string' ||
    !/^[a-z][A-Za-z0-9_]{0,159}$/.test(alias) ||
    names.has(alias) ||
    [
      'constructor',
      'prototype',
      'process',
      'console',
      'globalThis',
      'eval',
      'require',
      'undefined',
    ].includes(alias)
  )
    throw new Error('Nom de fonction Python invalide ou déjà utilisé.')
  names.add(alias)
}

// Le serveur garde la session et la correspondance avec les fonctions publiées.
// Dans la cellule, seuls les alias autorisés sont appelables.
export function linkKernel(aliases, inputs, modules = []) {
  if (!Array.isArray(aliases) || !aliases.length || aliases.length > 64)
    throw new Error('Liaisons Python invalides.')
  const names = new Set([...Object.keys(inputs), ...modules.map((m) => m.namespace)])
  for (const alias of aliases) addAlias(names, alias)
  return bridge(aliases, (alias, args) => {
    writeAll(1, Buffer.from('{"invoke":' + JSON.stringify(alias) + ',"args":' + args + '}\n'))
    const { text, data: reply } = readFrame(limit + 64)
    if (
      !reply ||
      typeof reply !== 'object' ||
      Object.keys(reply).length !== 1 ||
      !(Object.hasOwn(reply, 'value') || (typeof reply.error === 'string' && reply.error.length))
    )
      throw new Error('Réponse Python invalide.')
    if (Object.hasOwn(reply, 'value') && Buffer.byteLength(JSON.stringify(reply.value)) > limit)
      return '{"error":"Résultat Python trop volumineux (2 Mio maximum)."}'
    return text
  })
}

export function linkPython(groups, inputs, modules = []) {
  const fd = Number(process.argv[2])
  if (!Number.isInteger(fd) || fd < 3) throw new Error('Canal Python indisponible.')
  const names = new Set([...Object.keys(inputs), ...modules.map((m) => m.namespace)])
  if (!Array.isArray(groups) || !groups.length || groups.length > 64)
    throw new Error('Liaisons Python invalides.')
  let count = 0
  let total = 0
  for (const group of groups) {
    const { source, names: aliases } = group ?? {}
    if (
      typeof source !== 'string' ||
      Buffer.byteLength(source) > limit ||
      !aliases ||
      typeof aliases !== 'object' ||
      Array.isArray(aliases) ||
      !Object.keys(aliases).length
    )
      throw new Error('Liaison Python invalide.')
    total += Buffer.byteLength(source)
    if (total > 4 * limit) throw new Error('Sources Python trop volumineuses.')
    for (const [alias, name] of Object.entries(aliases)) {
      if (++count > 64 || typeof name !== 'string' || !/^[a-z][A-Za-z0-9_]{0,63}$/.test(name))
        throw new Error('Nom de fonction Python invalide ou déjà utilisé.')
      addAlias(names, alias)
    }
  }
  const { value, error } = JSON.parse(exchange(fd, JSON.stringify(groups)))
  if (error) throw new Error(error)
  return bridge(value, (alias, args) => exchange(fd, '[' + JSON.stringify(alias) + ',' + args + ']'))
}

function bridge(aliases, call) {
  return {
    aliases: JSON.stringify(aliases),
    invoke(alias, args) {
      // Ne laisser ni objet ni exception Node traverser le contexte de la cellule.
      if (typeof args !== 'string' || Buffer.byteLength(args) > limit)
        return '{"error":"Arguments Python invalides ou trop volumineux (2 Mio maximum)."}'
      try {
        return call(alias, args)
      } catch {
        return '{"error":"La fonction Python a interrompu le calcul."}'
      }
    },
  }
}

// Exécuté dans le contexte V8. Chaque fonction ferme sur son propre alias.
export function attachPython(encoded, invoke, register) {
  'use strict'
  const { parse, stringify } = JSON
  const { isArray } = Array
  const maxCalls = Number.MAX_SAFE_INTEGER
  function jsonType(value) {
    if (value === null) return 'null'
    if (isArray(value)) return 'array'
    return typeof value
  }
  function checked(_, value) {
    if (Number.isInteger(value) && !Number.isSafeInteger(value))
      throw new Error('Entier trop grand pour JavaScript. Utilisez une chaîne.')
    if (
      (typeof value === 'number' && !Number.isFinite(value)) ||
      ['undefined', 'bigint', 'function', 'symbol'].includes(typeof value) ||
      value instanceof Promise
    )
      throw new Error('Les arguments et résultats Python doivent être compatibles avec JSON.')
    return value
  }
  for (const alias of parse(encoded)) {
    const call = register(alias)
    globalThis[alias] = (...args) => {
      const sent = stringify(args, checked)
      const response = parse(invoke(alias, sent), checked)
      if (response.error)
        throw new Error('Erreur dans la fonction Python « ' + alias + ' ». ' + response.error)
      // Relever les types réellement envoyés, même si un argument définit toJSON.
      const values = parse(sent)
      const types = call.arguments
      types.length = 0
      for (let i = 0; i < values.length && i < 16; i++) types[i] = jsonType(values[i])
      if (values.length > 16) types[16] = 'more'
      call.result = jsonType(response.value)
      if (call.count < maxCalls) call.count++
      return response.value
    }
  }
}
