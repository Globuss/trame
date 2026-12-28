import { MAX_RESULT } from '@trame/execution-contract'
import { reject } from '../domain/errors'
import { result } from '../domain/protocol'
import type { PythonSession } from '../domain/python-bindings'
import type { KernelChannel } from './ports'

const decoder = new TextDecoder('utf-8', { fatal: true })

// Le runner JS peut demander un alias, jamais choisir une session, du code
// ou une autre définition. Les valeurs transitent sans journal ni cache.
function invocation(bytes: Buffer, targets: PythonSession['targets']) {
  const message = JSON.parse(decoder.decode(bytes))
  if (!message || !Object.hasOwn(message, 'invoke')) return
  const target = targets.get(message.invoke)
  if (!target || Object.keys(message).length !== 2 || !Array.isArray(message.args)) reject('failure')
  const args = JSON.stringify(message.args, (_key, value: unknown) => {
    if (
      typeof value === 'number' &&
      (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    )
      reject('failure')
    return value
  })
  if (Buffer.byteLength(args) > MAX_RESULT) reject('failure')
  const { publication, name } = target
  return Buffer.from(
    JSON.stringify({
      language: 'python',
      op: 'invoke',
      publication,
      name,
      args: message.args,
    }),
  )
}

export async function runWithPython(
  caller: KernelChannel,
  python: KernelChannel,
  input: Buffer,
  targets: PythonSession['targets'],
  callAliases: ReadonlySet<string>,
  deadline: AbortSignal,
) {
  try {
    let next = input
    for (;;) {
      deadline.throwIfAborted()
      const bytes = await caller.request(next, deadline)
      deadline.throwIfAborted()
      const request = invocation(bytes, targets)
      if (!request) return result(bytes, { callAliases })
      const reply = result(await python.request(request, deadline))
      // Un print() Python ne fait partie ni du résultat de l'appel ni de la console JS.
      next = Buffer.from(JSON.stringify('error' in reply ? reply : { value: reply.value }))
    }
  } finally {
    await caller.close()
  }
}
