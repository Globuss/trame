import { newQuickJSWASMModuleFromVariant, Scope, type QuickJSContext } from 'quickjs-emscripten-core'
import browserVariant from '@jitl/quickjs-singlefile-browser-release-sync'
import type { KernelInputs, KernelResult } from './protocol'
import { MAX_LOG } from './protocol'
import type { PythonBridge } from './python-bridge'
import type { CallSummary, ValueKind } from '@trame/execution-contract'

function kind(value: unknown): ValueKind {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value as ValueKind
}

async function transpile(source: string): Promise<string> {
  const { default: ts } = await import('typescript')
  const result = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    reportDiagnostics: true,
  })
  const error = result.diagnostics?.find((d) => d.category === ts.DiagnosticCategory.Error)
  if (error) {
    const line = error.file?.getLineAndCharacterOfPosition(error.start ?? 0).line
    throw new Error(
      `Erreur TypeScript à la ligne ${(line ?? 0) + 1}. ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`,
    )
  }
  return result.outputText
}

// Cette fonction s'exécute dans QuickJS. Le code de cellule n'obtient aucun objet hôte.
const setup = `
((inputs, maxLog, callbacks) => {
  let stdout = ""
  function checkedArgument(_, value) {
    if ((typeof value === "number" && !Number.isFinite(value)) || value instanceof Promise ||
        ["function", "undefined", "symbol", "bigint"].includes(typeof value))
      throw new Error("Un argument Python n’est pas compatible avec JSON.")
    if (Number.isInteger(value) && !Number.isSafeInteger(value))
      throw new Error("Entier trop grand pour JavaScript. Utilisez une chaîne.")
    return value
  }
  for (const [alias, invoke] of Object.entries(callbacks)) {
    inputs[alias] = (...args) => JSON.parse(invoke(JSON.stringify(args, checkedArgument)), checkedArgument)
  }
  function log(...args) {
    stdout += args.map(value => typeof value === "object" ? JSON.stringify(value) : String(value)).join(" ") + "\\n"
    if (stdout.length > maxLog) throw new Error("Affichage trop long (64 Kio maximum).")
  }
  const previous = new Map()
  function restore() {
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    }
  }
  try {
    for (const [name, value] of Object.entries({ ...inputs, console: { log, info: log, warn: log, error: log } })) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
      Object.defineProperty(globalThis, name, descriptor ? { value } : { value, writable: true, configurable: true })
      previous.set(name, descriptor)
    }
  } catch (error) {
    restore()
    throw error
  }
  function encode(value) {
    if (value instanceof Promise) throw new Error("Les promesses ne sont pas prises en charge.")
    return JSON.stringify({ value: value === undefined ? null : value, stdout }, (_, entry) => {
      if ((typeof entry === "number" && !Number.isFinite(entry))
        || ["function", "undefined", "symbol", "bigint"].includes(typeof entry)) {
        throw new Error("Le résultat doit être compatible avec JSON.")
      }
      return entry
    })
  }
  return { encode, restore }
})
`

export async function createSandbox() {
  const module = await newQuickJSWASMModuleFromVariant(browserVariant)
  const vm = module.newContext()
  vm.runtime.setMemoryLimit(64 * 1024 * 1024)
  return vm
}
export async function runJavaScript(
  source: string,
  inputs: KernelInputs,
  language: 'javascript' | 'typescript',
  runtime?: QuickJSContext,
  bridge?: PythonBridge,
): Promise<KernelResult> {
  const code = language === 'typescript' ? await transpile(source) : source
  const vm = runtime ?? (await createSandbox())
  return Scope.withScope((scope) => {
    if (!runtime) scope.manage(vm)
    const data = JSON.stringify(JSON.stringify(inputs))
    // Aucun objet hôte ne traverse la frontière. Chaque rappel ne reconnaît
    // qu'un alias décidé ici. Les deux sens utilisent des chaînes JSON.
    const callbacks = scope.manage(vm.newObject(vm.null))
    const calls = new Map<string, CallSummary>()
    for (const alias of bridge?.aliases ?? []) {
      const callback = scope.manage(
        vm.newFunction(alias, (args) => {
          if (!bridge || !args || vm.typeof(args) !== 'string')
            throw new Error('Arguments Python invalides.')
          const sent = vm.getString(args)
          const received = bridge.invoke(alias, sent)
          // Hors du contexte de cellule. Ne retenir aucune valeur ni clé métier.
          const values: unknown[] = JSON.parse(sent)
          const types: CallSummary['arguments'] = values.slice(0, 16).map(kind)
          if (values.length > 16) types.push('more')
          calls.set(alias, {
            alias,
            count: (calls.get(alias)?.count ?? 0) + 1,
            arguments: types,
            result: kind(JSON.parse(received)),
          })
          return vm.newString(received)
        }),
      )
      vm.setProp(callbacks, alias, callback)
    }
    const init = `callbacks => ${setup}(JSON.parse(${data}), ${MAX_LOG}, callbacks)`
    const prepare = scope.manage(vm.unwrapResult(vm.evalCode(init)))
    const bindings = scope.manage(vm.unwrapResult(vm.callFunction(prepare, vm.undefined, callbacks)))
    const encode = scope.manage(vm.getProp(bindings, 'encode'))
    const restore = scope.manage(vm.getProp(bindings, 'restore'))
    try {
      // Une liaison lexicale globale let/const prendrait silencieusement le pas sur l'entrée.
      const names = [...Object.keys(inputs), ...(bridge?.aliases ?? [])]
      if (runtime && names.length) {
        if (names.some((name) => !/^[a-z][A-Za-z0-9_]{0,159}$/.test(name))) {
          throw new Error('Nom d’entrée JavaScript invalide.')
        }
        const check = vm.evalCode('var ' + names.join(','), 'entrees.js', { type: 'global' })
        if (check.error) {
          check.error.dispose()
          throw new Error(
            'Une entrée est masquée par un nom let ou const. Renommez la variable ou redémarrez la session.',
          )
        }
        check.value.dispose()
      }
      const value = scope.manage(vm.unwrapResult(vm.evalCode(code, 'cellule.js', { type: 'global' })))
      const result = scope.manage(vm.unwrapResult(vm.callFunction(encode, vm.undefined, value)))
      const { value: output, stdout } = JSON.parse(vm.getString(result))
      return { value: output, stdout, ...(bridge && { calls: [...calls.values()] }) }
    } finally {
      vm.unwrapResult(vm.callFunction(restore, vm.undefined)).dispose()
    }
  })
}
