import { linkedFormat, type Cell, type Revision } from '@trame/domain'

export const sqlVersionDate = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

// Le résultat affiché de ces sources ne contient pas la relation entière.
export function isSqlPreview(
  source?: Pick<Cell, 'view' | 'parquet' | 'delimited'>,
  output?: { view?: true },
) {
  return !!(source?.view || output?.view || linkedFormat(source))
}

export function isQueryVersion(entry?: Revision): entry is Revision & {
  available: true
  tabular: true
  parquet?: never
  delimited?: never
  view?: never
} {
  return !!entry?.available && !!entry.tabular && !isSqlPreview(entry)
}

export const calculations = {
  rows: 'Aperçu des lignes',
  count: 'Nombre de lignes',
  sum: 'Somme',
  avg: 'Moyenne',
  median: 'Médiane',
  min: 'Minimum',
  max: 'Maximum',
}
export type Calculation = keyof typeof calculations
type Kind = 'Nombre' | 'Texte' | 'Booléen' | 'JSON' | 'Mixte' | 'Vide'
export type Column = { name: string; kind: Kind }

const schemaKinds = { BIGINT: 'Nombre', DOUBLE: 'Nombre', BOOLEAN: 'Booléen', VARCHAR: 'Texte' } as const

export function columnsOf(
  rows: Record<string, unknown>[],
  emptySchema?: Revision['emptySchema'],
): Column[] {
  if (!rows.length && emptySchema)
    return emptySchema.map(({ name, type }) => ({ name, kind: schemaKinds[type] }))
  const columns = new Map<string, Kind>()
  for (const row of rows) {
    for (const [name, value] of Object.entries(row)) {
      const current = columns.get(name) ?? 'Vide'
      const kind =
        value == null
          ? current
          : typeof value === 'string'
            ? 'Texte'
            : typeof value === 'number'
              ? 'Nombre'
              : typeof value === 'boolean'
                ? 'Booléen'
                : 'JSON'
      columns.set(name, current === 'Vide' || current === kind ? kind : 'Mixte')
    }
  }
  return Array.from(columns, ([name, kind]) => ({ name, kind }))
}

export function schemaChanges(before: Record<string, unknown>[], after: Record<string, unknown>[]) {
  const updated = new Map(columnsOf(after).map((c) => [c.name, c.kind]))
  const changes: string[] = []
  for (const { name, kind } of columnsOf(before)) {
    const next = updated.get(name)
    if (!next) changes.push('« ' + name + ' » supprimée')
    else if (kind !== 'Vide' && kind !== next) changes.push('« ' + name + ' » de ' + kind + ' à ' + next)
  }
  return changes
}

const aggregations = {
  count: ['COUNT', 'nombre'],
  sum: ['SUM', 'somme'],
  avg: ['AVG', 'moyenne'],
  median: ['MEDIAN', 'mediane'],
  min: ['MIN', 'minimum'],
  max: ['MAX', 'maximum'],
} as const

function quote(name: string) {
  if (!name || name.includes('\0')) throw new Error('Une colonne a un titre invalide.')
  return '"' + name.replaceAll('"', '""') + '"'
}

export type Query = {
  engine?: 'sqlite' | 'duckdb'
  revision?: number
  calculation: Calculation
  measure?: string
  group?: string
  filter?: { column: string; comparison: string; value: string }
}

// Les colonnes sont qualifiées pour que SQLite échoue si un fichier de remplacement
// a perdu un champ, même avec la compatibilité des chaînes entre guillemets doubles.
export function makeQuery(table: string, columns: Column[], query: Query): string {
  const { calculation, measure, group, filter, revision } = query
  if (revision !== undefined && (!Number.isSafeInteger(revision) || revision < 1))
    throw new Error('Choisissez un numéro de version valide.')
  if (calculation === 'median' && query.engine !== 'duckdb')
    throw new Error('Choisissez DuckDB pour calculer la médiane.')
  const fields = new Map(columns.map((c) => [c.name, c.kind]))
  if (
    !fields.size ||
    columns.some((c) => !c.name || c.name.includes('\0')) ||
    new Set(columns.map((c) => c.name.toLowerCase())).size !== columns.length
  )
    throw new Error('Vérifiez que les colonnes ont toutes un titre unique.')
  const reference = (key: string) => {
    if (!fields.has(key)) throw new Error('Colonne introuvable.')
    return 't.' + quote(key)
  }
  let projection = '*'
  if (calculation !== 'rows') {
    if (!Object.hasOwn(aggregations, calculation)) throw new Error('Calcul inconnu.')
    const [fn, label] = aggregations[calculation]
    const alias = group?.toLowerCase() === label ? label + '_total' : label
    if (calculation !== 'count' && (!measure || fields.get(measure) !== 'Nombre'))
      throw new Error('Choisissez une colonne numérique.')
    projection =
      (group ? reference(group) + ', ' : '') +
      fn +
      '(' +
      (calculation === 'count' ? '*' : reference(measure!)) +
      ') AS ' +
      quote(alias)
  }
  const version = revision === undefined ? '' : ' VERSION AS OF ' + revision
  const lines = ['SELECT ' + projection, 'FROM ' + quote(table) + version + ' AS t']
  if (filter) {
    const { column, comparison, value } = filter
    const numeric = fields.get(column) === 'Nombre'
    if (
      (!numeric && fields.get(column) !== 'Texte') ||
      !(numeric ? ['=', '<>', '>', '>=', '<', '<='] : ['=', '<>']).includes(comparison)
    )
      throw new Error('Condition de filtre invalide.')
    if (value.includes('\0')) throw new Error('Le filtre contient un caractère invalide.')
    const n = Number(value.replace(',', '.'))
    if (numeric && (!value.trim() || !Number.isFinite(n)))
      throw new Error('Indiquez un nombre pour ce filtre.')
    const literal = numeric ? String(n) : "'" + value.replaceAll("'", "''") + "'"
    lines.push('WHERE ' + reference(column) + ' ' + comparison + ' ' + literal)
  }
  if (calculation !== 'rows' && group)
    lines.push('GROUP BY ' + reference(group), 'ORDER BY 2 DESC, 1 ASC')
  if (query.engine !== 'duckdb' && (calculation === 'rows' || group)) lines.push('LIMIT 100')
  return lines.join('\n') + ';'
}
