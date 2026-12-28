import type { PublishedFunction } from './functions'

// Le ticket reste privé à l'onglet. Seuls les noms des fonctions choisies
// font partie du carnet, jamais le module ni les entrées de sa compilation.
export type RustLink = { namespace: string; names: string[]; ticket: string }
export const MAX_RUST_MODULES = 4
export const MAX_RUST_TICKET = 600 * 1024
export const MAX_RUST_FUNCTIONS = 32

const scalars = ['i32', 'u32', 'f32', 'f64', 'bool'] as const
type Scalar = (typeof scalars)[number]
export type RustFunction = PublishedFunction & {
  params: (Scalar | '&[f64]')[]
  returns: Scalar | 'str' | 'String'
}

export function isRustName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-z][A-Za-z0-9_]{0,63}$/.test(value) &&
    !['constructor', 'prototype', 'then'].includes(value)
  )
}

function isScalar(value: unknown): value is Scalar {
  return scalars.some((type) => type === value)
}

export function isRustManifest(value: unknown): value is RustFunction[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_RUST_FUNCTIONS) return false
  const names = new Set<string>()
  for (const fn of value) {
    if (
      !fn ||
      typeof fn !== 'object' ||
      Object.keys(fn).length !== 5 ||
      !isRustName(fn.name) ||
      names.has(fn.name) ||
      typeof fn.signature !== 'string' ||
      !fn.signature ||
      fn.signature.length > 512 ||
      typeof fn.documentation !== 'string' ||
      fn.documentation.length > 1024 ||
      !Array.isArray(fn.params) ||
      fn.params.length > 16 ||
      !fn.params.every((p: unknown) => p === '&[f64]' || isScalar(p)) ||
      !(isScalar(fn.returns) || fn.returns === 'str' || fn.returns === 'String')
    )
      return false
    names.add(fn.name)
  }
  return true
}
