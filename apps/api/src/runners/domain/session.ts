import {
  isSessionId,
  type KernelCapabilities,
  type KernelSessionRequest,
} from '@trame/execution-contract'
import { exact, reject } from './errors'

export function sessionId(value: unknown): string {
  if (!isSessionId(value)) reject('invalid')
  return value
}

export function sessionRequest(
  raw: unknown,
  capabilities: KernelCapabilities | undefined,
  source: string,
  inputCount: number,
): KernelSessionRequest {
  if (!capabilities?.interactive) reject('invalid')
  const { id, action, cursor } = exact(raw, ['id', 'action', 'cursor'])
  if (action === 'inspect' || action === 'complete') {
    const allowed = action === 'inspect' ? capabilities.inspection : capabilities.completion
    if (
      !allowed ||
      inputCount ||
      source.length > 8192 ||
      typeof cursor !== 'number' ||
      !Number.isInteger(cursor) ||
      cursor < 0 ||
      cursor > Array.from(source).length
    )
      reject('invalid')
    return { id: sessionId(id), action, cursor }
  }
  if (cursor !== undefined || (action !== 'open' && action !== 'run' && action !== 'close'))
    reject('invalid')
  if (action === 'close' && (source.length || inputCount)) reject('invalid')
  return { id: sessionId(id), action }
}
