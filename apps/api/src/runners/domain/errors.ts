export type Problem =
  | 'compilation'
  | 'relation'
  | 'lake'
  | 'invalid'
  | 'limit'
  | 'conflict'
  | 'busy'
  | 'unavailable'
  | 'failure'
  | 'timeout'
  | 'space'
  | 'expired'
export class RunnerError extends Error {
  constructor(readonly problem: Problem) {
    super(problem)
  }
}
export function reject(problem: Problem): never {
  throw new RunnerError(problem)
}
export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) reject('invalid')
  return value as Record<string, unknown>
}
export function exact(value: unknown, keys: string[]) {
  const obj = record(value)
  if (Object.keys(obj).some((k) => !keys.includes(k))) reject('invalid')
  return obj
}
