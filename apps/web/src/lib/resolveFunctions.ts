import type { Cell } from '@trame/domain'
import type { ResolvedFunction } from '@trame/execution-contract'
import type { Output } from './session'

// Une référence du document vise la dernière publication active. La version est
// figée ici pour cette exécution puis conservée dans les entrées du registre.
export function resolveFunctions(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
): ResolvedFunction[] {
  return (cell.bindings ?? []).map((binding) => {
    const producer = cells.get(binding.cellId)
    if (!producer || producer.disabled || !cell.dependsOn.includes(binding.cellId))
      throw new Error('La source de la fonction « ' + binding.name + ' » est indisponible.')
    const output = results[producer.id]
    if (
      (producer.type !== 'python' && producer.type !== 'rust') ||
      !output?.revision ||
      output.stale ||
      output.error ||
      !output.functions?.some((fn) => fn.name === binding.name)
    )
      throw new Error(
        'La fonction ' +
          (producer.type === 'python' ? 'Python' : 'Rust') +
          ' « ' +
          binding.name +
          ' » n’est plus disponible dans « ' +
          producer.name +
          ' ». Vérifiez la liaison.',
      )
    return { ...binding, language: producer.type, revision: output.revision, source: producer.source }
  })
}
