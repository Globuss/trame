import {
  isRustName,
  MAX_RUST_FUNCTIONS,
  MAX_RUST_MODULES,
  type KernelLanguage,
} from '@trame/execution-contract'
import { readArtifact } from './compilation'
import { exact, reject } from './errors'
import type { Profile } from './profiles'

// Le client choisit un sous-ensemble des exports. Le module et les types
// proviennent exclusivement du ticket émis pour ce profil.
export function resolveRustModules(
  raw: unknown,
  profile: Profile,
  language: KernelLanguage,
  inputs: Set<string>,
  aliases?: ReadonlySet<string>,
) {
  if (raw === undefined) return
  if (
    !profile.rustFunctions ||
    (language !== 'javascript' && language !== 'typescript') ||
    !Array.isArray(raw) ||
    !raw.length ||
    raw.length > MAX_RUST_MODULES
  )
    reject('invalid')
  const namespaces = new Set(inputs)
  let count = aliases?.size ?? 0
  return raw.map((entry: unknown) => {
    const { namespace, ticket, names } = exact(entry, ['namespace', 'names', 'ticket'])
    if (
      typeof namespace !== 'string' ||
      !/^[a-z][a-z0-9_]{0,63}$/.test(namespace) ||
      [
        'constructor',
        'prototype',
        'console',
        'process',
        'require',
        'module',
        'exports',
        'undefined',
        'eval',
      ].includes(namespace) ||
      namespaces.has(namespace) ||
      aliases?.has(namespace) ||
      !Array.isArray(names) ||
      !names.length ||
      names.length > MAX_RUST_FUNCTIONS ||
      new Set(names).size !== names.length ||
      !names.every(isRustName)
    )
      reject('invalid')
    namespaces.add(namespace)
    count += names.length
    if (count > 64) reject('limit')
    const module = readArtifact(profile.version, ticket)
    if (!module) return reject('compilation')
    const functions = names.map((name: string) => {
      const match = module.functions?.find((fn) => fn.name === name)
      if (!match) return reject('invalid')
      return { name, params: match.params, returns: match.returns }
    })
    return { namespace, wasm: module.wasm, functions }
  })
}
