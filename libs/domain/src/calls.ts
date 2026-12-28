import {
  isCallReport,
  type CallSummary,
  type PublishedFunction,
} from '../../execution-contract/src/functions'
import type { Cell } from './types'
import type { RevisionInput } from './registry'

export type RevisionCall = CallSummary & RevisionInput & { name: string }

export function callProvenance(
  cell: Cell,
  inputs: readonly RevisionInput[],
  calls?: readonly CallSummary[],
) {
  if (!calls) return
  const bindings = new Map(cell.bindings?.map((ref) => [ref.alias, ref]))
  if (!isCallReport(calls, new Set(bindings.keys()))) throw new Error('Historique des appels invalide.')
  return calls.map(({ alias, count, arguments: args, result }): RevisionCall => {
    const { cellId, name } = bindings.get(alias)!
    const input = inputs.find((item) => item.cellId === cellId)
    if (!input) throw new Error('Version de la fonction introuvable.')
    return { cellId, revision: input.revision, name, alias, count, arguments: args, result }
  })
}

export function declaredTypes({ params, returns }: PublishedFunction) {
  if (!params || !returns) return
  if (
    params.length > 256 ||
    params.some((type) => typeof type !== 'string' || type.length > 512) ||
    typeof returns !== 'string' ||
    returns.length > 512
  )
    throw new Error('Types de fonction invalides.')
  return { params: [...params], returns }
}
