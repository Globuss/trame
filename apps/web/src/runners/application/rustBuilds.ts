import { MAX_RUST_MODULES, type RustLink } from '@trame/execution-contract'
import type { FunctionBinding } from '@trame/kernels'

// Uniquement en mémoire et privé au carnet et au profil de calcul.
export class RustBuilds {
  private readonly tickets = new Map<string, string>()

  get(source: string) {
    const ticket = this.tickets.get(source)
    if (ticket) this.save(source, ticket)
    return ticket
  }

  save(source: string, ticket: string) {
    this.tickets.delete(source)
    this.tickets.set(source, ticket)
    if (this.tickets.size > MAX_RUST_MODULES) this.tickets.delete(this.tickets.keys().next().value!)
  }

  link(bindings: FunctionBinding[]) {
    const modules = new Map<string, RustLink>()
    for (const { alias, name, source, cellId } of bindings) {
      const namespace = alias.split('.')[0]
      if (alias !== namespace + '.' + name)
        throw new Error('Les appels de fonctions Python nécessitent le navigateur.')
      const ticket = this.get(source)
      if (!ticket)
        throw new Error(
          'Le module Rust « ' + namespace + ' » n’est plus en mémoire. Relancez sa cellule.',
        )
      const module = modules.get(cellId) ?? { namespace, ticket, names: [] }
      if (module.namespace !== namespace || module.ticket !== ticket)
        throw new Error('Fonctions Rust incompatibles pour « ' + namespace + ' ».')
      module.names.push(name)
      modules.set(cellId, module)
    }
    return [...modules.values()]
  }

  clear() {
    this.tickets.clear()
  }
}
