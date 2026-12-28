// Petit module autonome pour les tests Node sans compilateur Rust ni dépendance.
// Sections WebAssembly de moins de 128 octets, avec les indices sur un octet.
const name = (text) => [text.length, ...Buffer.from(text)]
const section = (id, bytes) => [id, bytes.length, ...bytes]
const vector = (items) => [items.length, ...items.flat()]
const i32 = 0x7f
const i64 = 0x7e
const f64 = 0x7c
const type = (args, ret = []) => [0x60, ...vector(args), ...vector(ret)]

export function fixture() {
  const types = [
    type([]),
    type([i32, i32], [i32]),
    type([i32], [i32]),
    type([i32, i32]),
    type([i32, i32], [f64]),
    type([], [i32]),
    type([f64], [f64]),
  ]
  const functions = [
    ['trame_fn_add', 1, [0x20, 0, 0x20, 1, 0x6a]], // addition i32
    ['trame_fn_id', 2, [0x20, 0]], // identité i32
    ['trame_fn_f', 6, [0x20, 0]], // identité f64
    ['trame_alloc', 2, [0x41, 8]], // emplacement fixe
    ['trame_free', 3, []],
    ['trame_fn_first', 4, [0x20, 0, 0x2b, 3, 0]], // f64.load
    ['trame_fn_log', 5, [0x10, 0, 0x41, 0]], // appel WASI
  ]
  return moduleBytes(types, functions)
}

// L’adresse et la taille sont lues en mémoire, suivies du témoin de libération.
export function textFixture(bytes, length = bytes.length, ptr = 16) {
  const data = Buffer.alloc(16 + bytes.length)
  data.writeUInt32LE(ptr, 0)
  data.writeUInt32LE(length, 4)
  data.set(bytes, 16)
  const types = [type([]), type([], [i64]), type([i32, i32]), type([], [i32])]
  const functions = [
    ['trame_fn_main', 1, [0x41, 0, 0x29, 3, 0]], // i64.load
    ['trame_free_str', 2, [0x41, 8, 0x41, 1, 0x3a, 0, 0]], // i32.store8
    ['trame_fn_freed', 3, [0x41, 8, 0x2d, 0, 0]], // i32.load8_u
  ]
  return moduleBytes(types, functions, data)
}

function moduleBytes(types, functions, data) {
  const exports = [
    [...name('memory'), 2, 0],
    ...functions.map(([label], index) => [...name(label), 0, index + 1]),
  ]
  return Buffer.from([
    0,
    97,
    115,
    109,
    1,
    0,
    0,
    0,
    ...section(1, vector(types)),
    ...section(2, [1, ...name('wasi_snapshot_preview1'), ...name('fd_write'), 0, 0]),
    ...section(3, vector(functions.map(([, type]) => type))),
    ...section(5, [1, 0, 1]),
    ...section(7, vector(exports)),
    ...section(10, vector(functions.map(([, , body]) => [body.length + 2, 0, ...body, 0x0b]))),
    ...(data ? section(11, [1, 0, 0x41, 0, 0x0b, data.length, ...data]) : []),
  ]).toString('base64')
}
