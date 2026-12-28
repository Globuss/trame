import { asTable } from './tabular'

type Row = Record<string, unknown>
type Key = string | number
type KeyOption = { name: string; issue?: string }
export type RowPreview = {
  key?: Key
  fields: Array<{ name: string; before: unknown; after: unknown }>
  omitted: number
}
export type ChangeGroup = { count: number; rows: RowPreview[] }
export type TableDiff = {
  options: KeyOption[]
  key?: string
  issue?: string
  suggestion?: string
  changes?: { added: ChangeGroup; removed: ChangeGroup; modified: ChangeGroup }
}

const maxRows = 3
const maxFields = 3

function priority(name: string) {
  const clean = name
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  if (clean === 'id' || clean === 'identifiant') return 0
  if (clean === 'code' || clean === 'commande') return 1
  if (/^(numero|n|no|id|code|numerode|node|nde)commande$/.test(clean)) return 2
  if (/^code|^id[_ -]|[_ -]id$/i.test(name)) return 3
  return 4
}

function columns(rows: Row[]) {
  const names = new Set<string>()
  for (const row of rows) for (const name of Object.keys(row)) if (name.trim()) names.add(name)
  return names
}

function keyIssue(rows: Row[], name: string, side: string) {
  const seen = new Set<Key>()
  for (const row of rows) {
    const key = Object.hasOwn(row, name) ? row[name] : null
    if (key == null || (typeof key === 'string' && !key.trim()))
      return 'Valeur vide ou absente dans ' + side
    if (typeof key !== 'string' && !(typeof key === 'number' && Number.isFinite(key)))
      return 'Clé invalide dans ' + side + '. Utilisez du texte ou un nombre'
    if (seen.has(key)) return 'Doublon dans ' + side
    seen.add(key)
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((x, i) => sameValue(x, b[i]))
    )
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => Object.hasOwn(b, k) && sameValue((a as Row)[k], (b as Row)[k]))
  )
}

function field(row: Row | undefined, name: string) {
  return row && Object.hasOwn(row, name) ? row[name] : undefined
}

function record(group: ChangeGroup, before?: Row, after?: Row, key?: string) {
  if (group.rows.length >= maxRows) {
    if (!before || !after || !sameValue(before, after)) group.count++
    return
  }
  const example: RowPreview = {
    key: key ? ((after ?? before)![key] as Key) : undefined,
    fields: [],
    omitted: 0,
  }
  const names = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])
  for (const name of names) {
    if (name === key) continue
    const a = field(before, name)
    const b = field(after, name)
    if (sameValue(a, b)) continue
    if (example.fields.length === maxFields) example.omitted++
    else example.fields.push({ name, before: a, after: b })
  }
  if (before && after && !example.fields.length) return
  group.count++
  group.rows.push(example)
}

function group(): ChangeGroup {
  return { count: 0, rows: [] }
}

/** Comparaison complète par clé, avec un aperçu borné. Aucun rapprochement par position. */
export function compareTables(before: unknown, after: unknown, selected?: string): TableDiff | null {
  if (!Array.isArray(before) || !Array.isArray(after)) return null
  const previous = asTable(before)
  const current = before === after ? previous : asTable(after)
  if (!previous || !current) {
    const row = (item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    return before.every(row) && after.every(row)
      ? {
          options: [],
          issue: 'Tableau trop grand. Limitez chaque résultat à 200 colonnes et 500 000 valeurs.',
        }
      : null
  }
  const changes = { added: group(), removed: group(), modified: group() }
  if (!previous.length || !current.length) {
    for (const row of previous) record(changes.removed, row)
    for (const row of current) record(changes.added, undefined, row)
    return { options: [], changes }
  }

  const left = columns(previous)
  const right = previous === current ? left : columns(current)
  const options = [...left]
    .filter((name) => right.has(name))
    .sort((a, b) => priority(a) - priority(b))
    .map((name) => ({
      name,
      issue:
        keyIssue(previous, name, 'la référence') ??
        (previous === current ? undefined : keyIssue(current, name, 'le résultat actuel')),
    }))
  if (!options.length) return { options, issue: 'Aucune colonne commune pour associer les lignes.' }

  const choice =
    selected === undefined
      ? (options.find((option) => !option.issue) ?? options[0])
      : options.find((option) => option.name === selected)
  if (!choice)
    return { options, key: selected, issue: 'La clé choisie a disparu. Choisissez une autre colonne.' }
  const key = choice.name
  if (choice.issue)
    return {
      options,
      key,
      issue: choice.issue + '. Chaque ligne doit avoir une clé unique et non vide.',
    }

  const suggestion =
    selected === undefined && options[0].issue
      ? 'La colonne « ' +
        options[0].name +
        ' » ne convient pas. ' +
        options[0].issue +
        '. Vérifiez la clé proposée.'
      : undefined
  if (previous === current) return { options, key, changes, suggestion }

  // Map préserve la distinction entre les identifiants texte « 001 », « 1 » et le nombre 1.
  const remaining = new Map<Key, Row>()
  for (const row of previous) remaining.set(row[key] as Key, row)
  for (const row of current) {
    const value = row[key] as Key
    const prior = remaining.get(value)
    if (prior) {
      remaining.delete(value)
      record(changes.modified, prior, row, key)
    } else record(changes.added, undefined, row, key)
  }
  for (const row of remaining.values()) record(changes.removed, row, undefined, key)
  return { options, key, changes, suggestion }
}
