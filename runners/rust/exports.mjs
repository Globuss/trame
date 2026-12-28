import { spawnSync } from 'node:child_process'

export function discover(source) {
  if (!source.includes('pub')) return []
  const parsed = spawnSync('/opt/trame/trame-exports', [], {
    input: source,
    maxBuffer: 64 * 1024 + 1,
    encoding: 'utf8',
    env: {},
  })
  return parsed.status === 0 ? JSON.parse(parsed.stdout) : []
}

// Seuls le nom contrôlé par l'analyseur et ses types autorisés entrent dans les
// adaptateurs. Les noms de paramètres, les docs et les données restent à part.
function adapter({ name, params, returns }) {
  const parameters = []
  const args = params.map((type, index) => {
    const id = '__arg' + index
    if (type !== '&[f64]') {
      parameters.push(id + ':' + type)
      return id
    }
    parameters.push(id + ':*const f64', id + '_len:u32')
    return `unsafe{::std::slice::from_raw_parts(${id},${id}_len as usize)}`
  })
  const call = `${name}(${args.join(',')})`
  const text = returns === 'str' || returns === 'String'
  const pack = returns === 'str' ? 'static_text' : 'owned_text'
  const result = text ? `trame_cell::${pack}(${call})` : call
  // La constante anonyme isole les déclarations, même si deux exports ont la même signature.
  return (
    `const _:()={#[export_name="trame_fn_${name}"]` +
    `pub extern "C" fn __invoke(${parameters.join(',')})->${text ? 'u64' : returns}{${result}}};`
  )
}

export function prelude(functions) {
  const buffers = functions.some((fn) => fn.params.includes('&[f64]'))
  const strings = functions.some((fn) => fn.returns === 'String')
  return (
    (buffers ? 'trame_cell::export_buffers!();' : '') +
    (strings ? 'trame_cell::export_text_release!();' : '') +
    functions.map(adapter).join('')
  )
}
