import type { Cell, Notebook } from '@trame/domain'
import { isPythonAlias } from '@trame/execution-contract'

// Une cellule liée par fonction ne transmet plus sa valeur. Pour Rust, conserver
// aussi le préfixe du premier appel quand la cellule a été renommée.
export function functionAliases(doc: Notebook, cell: Cell) {
  const bindings = cell.bindings ?? []
  const variables = new Set(cell.dependsOn)
  const namespaces = new Map<string, string>()
  const occupied = new Set<string>()
  for (const { cellId, alias } of bindings) {
    variables.delete(cellId)
    const [identifier, member] = alias.split('.')
    occupied.add(identifier)
    if (member) namespaces.set(cellId, identifier)
  }
  const owners = new Map<string, string>()
  const cellNames = new Set<string>()
  for (const input of doc.cells) {
    cellNames.add(input.name)
    if (variables.has(input.id)) owners.set(input.name, input.id)
  }
  return (target: Cell, name: string) => {
    const taken = (alias: string) =>
      occupied.has(alias) || (owners.has(alias) && owners.get(alias) !== target.id)
    if (target.type === 'rust') {
      let prefix = namespaces.get(target.id)
      if (!prefix) {
        prefix = target.name
        for (let i = 2; taken(prefix) || (prefix !== target.name && cellNames.has(prefix)); i++) {
          const suffix = '_' + i
          prefix = target.name.slice(0, 64 - suffix.length) + suffix
        }
        namespaces.set(target.id, prefix)
      }
      return prefix + '.' + name
    }
    const known = bindings.find((item) => item.cellId === target.id && item.name === name)
    if (known) return known.alias
    if (isPythonAlias(name) && !taken(name)) return name
    const base = target.name + '_' + name
    let alias = base
    for (let i = 2; taken(alias); i++) alias = base + '_' + i
    return alias
  }
}
