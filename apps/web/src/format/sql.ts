import { sqlMutationTarget, sqlTables } from '@trame/domain'
import { duckdb, formatDialect, sqlite } from 'sql-formatter'
import { rewriteTables } from '@/lib/sqlHistory'
import { FormatError } from './contract'

export function formatSql(source: string, engine: 'duckdb' | 'sqlite' = 'duckdb'): string {
  // DuckDB concatène deux chaînes si elles sont séparées par un saut de ligne.
  // Le formateur remplace ce saut de ligne par une espace.
  if (engine === 'duckdb' && /'[ \t]*[\r\n]\s*'/.test(source))
    throw new FormatError('Utilisez || entre les chaînes avant de formater cette requête DuckDB.')
  const refs = sqlTables(source)
  if (refs.some((ref) => ref.revision === 0) || sqlMutationTarget(source)?.revision !== undefined)
    throw new FormatError('Vérifiez les versions des tables avant de formater la requête.')

  // Le formateur sépare « @v1 » de la table. Traiter chaque référence versionnée
  // comme un seul identifiant, puis restaurer le texte original à sa position.
  const masked = rewriteTables(source, refs, ({ revision }, i) =>
    revision === undefined ? undefined : `"trame_version_${i}"`,
  )
  let formatted: string
  try {
    formatted = formatDialect(masked, { dialect: engine === 'sqlite' ? sqlite : duckdb })
  } catch {
    throw new FormatError('Impossible de formater la requête. Vérifiez la syntaxe SQL.')
  }
  if (masked === source) return formatted
  const tables = sqlTables(formatted)
  if (tables.length !== refs.length)
    throw new FormatError('Impossible de préserver les références aux tables.')
  return rewriteTables(formatted, tables, ({ name }, i) => {
    const ref = refs[i]
    if (ref.revision === undefined) return
    if (name !== `trame_version_${i}`)
      throw new FormatError('Impossible de préserver les versions des tables.')
    return source.slice(ref.from, ref.to)
  })
}
