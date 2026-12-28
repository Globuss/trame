import {
  isPythonAlias,
  isPythonFunctionName,
  MAX_INPUTS,
  MAX_PYTHON_FUNCTIONS,
  MAX_SOURCE,
  type KernelLanguage,
  type LivePythonBinding,
  type PythonBindingGroup,
} from '@trame/execution-contract'
import { exact, record, reject } from './errors'
import type { Profile } from './profiles'
import { sessionId } from './session'

// Le conteneur Node ne reçoit que les alias. L'API garde la correspondance
// avec la session et la définition choisies par le carnet.
export function resolvePythonSession(
  raw: unknown,
  profile: Profile,
  language: KernelLanguage,
  inputs: ReadonlySet<string>,
) {
  if (raw === undefined) return
  if (!profile.pythonSessionFunctions || (language !== 'javascript' && language !== 'typescript'))
    reject('invalid')
  const { id, bindings } = exact(raw, ['id', 'bindings'])
  const kernel = sessionId(id)
  if (!Array.isArray(bindings) || !bindings.length) reject('invalid')
  if (bindings.length > MAX_PYTHON_FUNCTIONS) reject('limit')
  const targets = new Map<string, LivePythonBinding>()
  for (const binding of bindings) {
    const { name, alias, publication } = exact(binding, ['name', 'alias', 'publication'])
    if (
      !isPythonAlias(alias) ||
      !isPythonFunctionName(name) ||
      inputs.has(alias) ||
      targets.has(alias) ||
      publication === kernel
    )
      reject('invalid')
    targets.set(alias, { name, alias, publication: sessionId(publication) })
  }
  return { id: kernel, version: profile.version, targets }
}

export type PythonSession = NonNullable<ReturnType<typeof resolvePythonSession>>

// Les alias partagent le même espace que les entrées et les modules Rust.
// Les sources restent des chaînes opaques jusqu’au conteneur de la cellule.
export function resolvePythonBindings(
  raw: unknown,
  profile: Profile,
  language: KernelLanguage,
  inputs: ReadonlySet<string>,
) {
  if (raw === undefined) return
  if (
    !profile.pythonFunctions ||
    (language !== 'javascript' && language !== 'typescript') ||
    !Array.isArray(raw) ||
    !raw.length
  )
    reject('invalid')
  if (raw.length > MAX_PYTHON_FUNCTIONS) reject('limit')
  const aliases = new Set<string>()
  let total = 0
  const groups = raw.map((entry: unknown): PythonBindingGroup => {
    const { source, names } = exact(entry, ['source', 'names'])
    if (typeof source !== 'string' || !source.length) reject('invalid')
    const bytes = Buffer.byteLength(source)
    total += bytes
    if (bytes > MAX_SOURCE || total > MAX_INPUTS) reject('limit')
    const targets = record(names)
    const keys = Object.keys(targets)
    if (!keys.length) reject('invalid')
    if (aliases.size + keys.length > MAX_PYTHON_FUNCTIONS) reject('limit')
    const bindings: Record<string, string> = {}
    for (const alias of keys) {
      const name = targets[alias]
      if (
        !isPythonAlias(alias) ||
        !isPythonFunctionName(name) ||
        inputs.has(alias) ||
        aliases.has(alias)
      )
        reject('invalid')
      bindings[alias] = name
      aliases.add(alias)
    }
    return { source, names: bindings }
  })
  return { groups, aliases }
}
