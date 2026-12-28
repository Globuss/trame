import type { Cell } from '@trame/domain'
import type { ResolvedFunction } from '@trame/execution-contract'
import type { Output } from './session'

// Une session Python partage un espace de noms. Conserver les résultats et
// l'historique de l'ancienne cellule, mais retirer ses fonctions remplacées.
export function publishOutput(results: Record<string, Output>, id: string, output: Output) {
  const next = { ...results, [id]: output }
  if (!output.publication || !output.functions?.length) return next
  const names = new Set(output.functions.map((fn) => fn.name))
  for (const [source, previous] of Object.entries(results)) {
    if (source === id || !previous.publication || !previous.functions?.length) continue
    const functions = previous.functions.filter((fn) => !names.has(fn.name))
    if (functions.length !== previous.functions.length) next[source] = { ...previous, functions }
  }
  return next
}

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
      output?.publication &&
      !output.stale &&
      !output.functions?.some((fn) => fn.name === binding.name)
    )
      throw new Error(
        'Fonction Python remplacée ou expirée. Relancez « ' +
          producer.name +
          ' » ou choisissez la nouvelle définition avec @.',
      )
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
    return {
      ...binding,
      language: producer.type,
      revision: output.revision,
      source: output.publication ? '' : producer.source,
      ...(output.publication && { publication: output.publication }),
    }
  })
}
