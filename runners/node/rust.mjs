const scalars = new Set(['bool', 'i32', 'u32', 'f32', 'f64'])
const reserved = new Set(
  'console constructor prototype process require module exports undefined eval'.split(' '),
)

// L’API vérifie les tickets. Le runner vérifie en plus son contrat d’entrée
// et ne transfère au contexte V8 qu’une chaîne, sans Buffer ni objet Node.
export function encodeRustModules(modules, inputs) {
  if (!Array.isArray(modules) || !modules.length || modules.length > 4)
    throw new Error('Un à quatre modules Rust sont attendus.')
  const taken = new Set(Object.keys(inputs))
  let count = 0
  const encoded = modules.map((entry) => {
    const { namespace, wasm, functions } = entry ?? {}
    if (
      typeof namespace !== 'string' ||
      !/^[a-z][a-z0-9_]{0,63}$/.test(namespace) ||
      reserved.has(namespace) ||
      taken.has(namespace)
    )
      throw new Error('Nom de cellule Rust invalide ou déjà utilisé.')
    taken.add(namespace)
    if (
      typeof wasm !== 'string' ||
      wasm.length > 512 * 1024 ||
      !/^AGFzbQ[A-Za-z0-9+/]*={0,2}$/.test(wasm) ||
      !Array.isArray(functions) ||
      !functions.length ||
      functions.length > 32
    )
      throw new Error('Module Rust invalide.')
    count += functions.length
    if (count > 64) throw new Error('Une cellule accepte au maximum 64 liaisons de fonctions.')
    const names = new Set()
    const bindings = functions.map((binding) => {
      const { name, params, returns } = binding ?? {}
      if (
        typeof name !== 'string' ||
        !/^[a-z][a-zA-Z0-9_]{0,63}$/.test(name) ||
        ['constructor', 'prototype', 'then'].includes(name) ||
        names.has(name) ||
        !Array.isArray(params) ||
        params.length > 16 ||
        params.some((type) => !scalars.has(type) && type !== '&[f64]') ||
        (!scalars.has(returns) && returns !== 'str' && returns !== 'String')
      )
        throw new Error('Signature de fonction Rust invalide.')
      names.add(name)
      return { name, params, returns }
    })
    return { namespace, binary: Buffer.from(wasm, 'base64').toString('latin1'), bindings }
  })
  return JSON.stringify(encoded)
}

// Cette fonction est compilée dans le contexte de la cellule, avant son code.
// Le programme principal et ses entrées ne sont jamais exécutés ici.
export function attachRust(encoded, register) {
  const maxCalls = Number.MAX_SAFE_INTEGER

  function jsonType(type) {
    if (type === 'bool') return 'boolean'
    if (type === '&[f64]') return 'array'
    if (type === 'str' || type === 'String') return 'string'
    return 'number'
  }

  function load(binary) {
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    const module = new WebAssembly.Module(bytes)
    const wasi = Object.create(null)
    for (const { module: origin, name, kind } of WebAssembly.Module.imports(module)) {
      if (origin !== 'wasi_snapshot_preview1' || kind !== 'function')
        throw new Error('Ce module Rust demande un import non pris en charge.')
      wasi[name] = (fd) => {
        if (name === 'fd_write' && fd === 2)
          throw new Error(
            'Le code Rust a tenté d’écrire sur la sortie d’erreur (WASI). Vérifiez les appels à panic!, unwrap() ou eprintln!.',
          )
        throw new Error(
          'Les fonctions Rust liées ne peuvent pas utiliser WASI (console, fichiers, horloge).',
        )
      }
    }
    return new WebAssembly.Instance(module, { wasi_snapshot_preview1: wasi }).exports
  }

  function scalar(value, type, index) {
    switch (type) {
      case 'bool':
        if (typeof value === 'boolean') return Number(value)
        break
      case 'i32':
        if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) return value
        break
      case 'u32':
        if (Number.isInteger(value) && value >= 0 && value <= 4294967295) return value
        break
      case 'f32':
        if (Number.isFinite(value) && Number.isFinite(Math.fround(value))) return value
        break
      case 'f64':
        if (Number.isFinite(value)) return value
        break
    }
    throw new Error('L’argument ' + (index + 1) + ' doit être de type ' + type + '.')
  }

  function withSlices(wasm, fn, params, args) {
    const allocations = []
    const values = []
    let remaining = 1024 * 1024 // 8 Mio pour tous les tableaux de cet appel
    try {
      for (let i = 0; i < params.length; i++) {
        if (params[i] !== '&[f64]') {
          values.push(scalar(args[i], params[i], i))
          continue
        }
        const array = args[i]
        if (!Array.isArray(array) && !(array instanceof Float64Array))
          throw new Error('L’argument ' + (i + 1) + ' doit être un tableau de nombres.')
        const length = array.length
        if (!Number.isSafeInteger(length) || length < 0 || length > remaining)
          throw new Error('Tableaux Rust trop volumineux (8 Mio maximum par appel).')
        remaining -= length
        const ptr = wasm.trame_alloc(length) >>> 0
        if (!ptr || ptr % 8 || ptr + length * 8 > wasm.memory.buffer.byteLength)
          throw new Error('Allocation du tableau Rust impossible.')
        allocations.push({ ptr, length })
        const view = new Float64Array(wasm.memory.buffer, ptr, length)
        for (let j = 0; j < length; j++) {
          const value = array[j]
          if (!Number.isFinite(value))
            throw new Error('Nombre attendu dans l’argument ' + (i + 1) + ' à l’indice ' + j + '.')
          view[j] = value
        }
        values.push(ptr, length)
      }
      return fn(...values)
    } finally {
      for (const { ptr, length } of allocations) wasm.trame_free(ptr, length)
    }
  }

  // Le contexte V8 ne fournit pas TextDecoder. Son décodeur d’URI valide
  // strictement l’UTF-8, y compris les séquences tronquées et les surrogates.
  // Garder les blocs courts et couper uniquement entre deux caractères.
  const decode = decodeURIComponent
  const escaped = Array.from({ length: 256 }, (_, byte) =>
    byte < 128 && byte !== 37 ? String.fromCharCode(byte) : '%' + byte.toString(16).padStart(2, '0'),
  )
  function utf8(bytes) {
    let text = ''
    for (let offset = 0; offset < bytes.length;) {
      let end = Math.min(offset + 8192, bytes.length)
      while (end > offset && (bytes[end] & 0xc0) === 0x80) end--
      if (end === offset) throw new Error('Texte Rust invalide en UTF-8.')
      let block = ''
      for (let i = offset; i < end; i++) block += escaped[bytes[i]]
      try {
        text += decode(block)
      } catch {
        throw new Error('Texte Rust invalide en UTF-8.')
      }
      offset = end
    }
    return text
  }

  function readText(wasm, packed, owned) {
    if (typeof packed !== 'bigint') throw new Error('Retour texte Rust invalide.')
    const ptr = Number(packed & 0xffffffffn)
    const length = Number((packed >> 32n) & 0xffffffffn)
    try {
      if (length > 2 * 1024 * 1024) throw new Error('Texte Rust trop volumineux (2 Mio maximum).')
      if (!ptr || ptr + length > wasm.memory.buffer.byteLength)
        throw new Error('Texte Rust hors des limites de la mémoire.')
      return utf8(new Uint8Array(wasm.memory.buffer, ptr, length))
    } finally {
      if (owned) wasm.trame_free_str(ptr, length)
    }
  }

  function bind(wasm, namespace, { name, params, returns }) {
    const label = 'Fonction Rust « ' + namespace + '.' + name + ' ». '
    const fn = wasm['trame_fn_' + name]
    const slices = params.includes('&[f64]')
    const text = returns === 'String' || returns === 'str'
    if (typeof fn !== 'function')
      throw new Error(label + 'Fonction introuvable. Relancez la cellule Rust.')
    if (
      text &&
      (!(wasm.memory instanceof WebAssembly.Memory) ||
        (returns === 'String' && typeof wasm.trame_free_str !== 'function'))
    )
      throw new Error(label + 'Module Rust incompatible avec les retours texte.')
    // Rust impose les types de la signature. Seul le compteur change dans la boucle chaude.
    const call = register(namespace + '.' + name, params.map(jsonType), jsonType(returns))
    return (...args) => {
      if (args.length !== params.length)
        throw new Error(
          label +
            'Vérifiez le nombre d’arguments (' +
            args.length +
            ' sur ' +
            params.length +
            ' attendus).',
        )
      try {
        let value
        if (slices) value = withSlices(wasm, fn, params, args)
        else {
          for (let i = 0; i < params.length; i++) args[i] = scalar(args[i], params[i], i)
          value = fn(...args)
        }
        if (text) value = readText(wasm, value, returns === 'String')
        else if (!Number.isFinite(value)) throw new Error('Le résultat doit être un nombre fini.')
        else if (returns === 'bool') value = value !== 0
        else if (returns === 'u32') value = value >>> 0
        if (call.count < maxCalls) call.count++
        return value
      } catch (error) {
        if (error instanceof WebAssembly.RuntimeError)
          throw new Error(
            label + 'Le calcul Rust a échoué. Vérifiez les arguments et les limites de mémoire.',
          )
        throw new Error(label + (error?.message || 'Échec de l’appel Rust.'))
      }
    }
  }

  for (const { namespace, binary, bindings } of JSON.parse(encoded)) {
    const wasm = load(binary)
    const functions = Object.create(null)
    for (const binding of bindings) functions[binding.name] = bind(wasm, namespace, binding)
    Object.defineProperty(globalThis, namespace, { value: Object.freeze(functions) })
  }
}
