import { isValidCellName } from '../../execution-contract/src'
import { validateQuality, type QualityRule } from './quality'

function fields(rule: QualityRule, table: string) {
  validateQuality(rule)
  if (!isValidCellName(table)) throw new Error('Choisissez un tableau comme source du contrôle.')
  if (!rule.column) throw new Error('Choisissez la colonne à contrôler.')
  if (['minimum', 'maximum', 'variation'].includes(rule.kind) && rule.threshold === undefined)
    throw new Error('Précisez le seuil du contrôle.')
  if (rule.kind === 'allowed' && !rule.values?.length)
    throw new Error('Indiquez les valeurs autorisées.')
  // Sans qualification, DuckDB résout une colonne absente du même nom
  // que la table comme la ligne entière et peut annoncer un faux succès.
  const column = 't."' + rule.column.replaceAll('"', '""') + '"'
  const number = `TRY_CAST(${column} AS DOUBLE)`
  return {
    name: '"' + table + '" AS t',
    column,
    finite: `CASE WHEN isfinite(${number}) THEN ${number} END`,
  }
}

// Le même prédicat sert au décompte et à la consultation des lignes.
// Les valeurs manquantes ont leur propre contrôle.
function condition(rule: QualityRule, column: string, finite: string) {
  switch (rule.kind) {
    case 'required':
      return column + ' IS NULL'
    case 'allowed': {
      const list = rule.values!.map((v) => "'" + v.replaceAll("'", "''") + "'")
      return `CAST(${column} AS VARCHAR) NOT IN (${list.join(', ')})`
    }
    case 'minimum':
    case 'maximum': {
      const op = rule.kind === 'minimum' ? '<' : '>'
      return `${column} IS NOT NULL AND coalesce(${finite} ${op} ${rule.threshold}, TRUE)`
    }
    default:
      throw new Error('Ce contrôle compare plusieurs lignes ou versions.')
  }
}

/** Une ligne agrégée, sans donnée brute. Pour une variation, chaque
 * instantané est interrogé séparément, puis la session compare les sommes. */
export function qualitySql(rule: QualityRule, table: string): string {
  const { column, finite, name } = fields(rule, table)
  if (rule.kind === 'variation')
    return `SELECT SUM(${finite}) AS amount,
  COUNT(${column}) - COUNT(${finite}) AS invalid
FROM ${name}`
  const present = `COUNT(${column})`
  const anomalies =
    rule.kind === 'unique'
      ? `${present} - COUNT(DISTINCT ${column})`
      : `COUNT(*) FILTER (WHERE ${condition(rule, column, finite)})`
  const measure = {
    minimum: `MIN(${finite})`,
    maximum: `MAX(${finite})`,
    required: 'COUNT(*)',
    unique: present,
    allowed: present,
  }[rule.kind]
  // Les contrôles de présence, d'unicité et de liste mesurent le nombre
  // de valeurs conformes. Les bornes mesurent l'extrême numérique observé.
  const numeric = rule.kind === 'minimum' || rule.kind === 'maximum'
  return `SELECT total, anomalies,
  CASE WHEN total > 0 THEN ${numeric ? 'observed' : 'observed - anomalies'} END AS measure,
  CASE WHEN anomalies = 0 THEN 'ok' ELSE '${rule.severity}' END AS status
FROM (
  SELECT COUNT(*) AS total, ${anomalies} AS anomalies, ${measure} AS observed
  FROM ${name}
) AS bilan`
}

// Les références texte à forte cardinalité dépassent le budget d'un seul
// GROUP BY. Répartir les clés avant de les comparer, sans les approximer.
// Vingt clés par partition suffisent pour l'aperçu de vingt lignes.
function duplicates(name: string, column: string) {
  const partitions = Array.from(
    { length: 8 },
    (_, i) =>
      `(SELECT ${column} FROM ${name}
   WHERE ${column} IS NOT NULL AND hash(${column}) % 8 = ${i}
   GROUP BY ${column} HAVING COUNT(*) > 1 LIMIT 20)`,
  )
  return `${column} IN (
  ${partitions.join('\n  UNION ALL\n  ')}
)`
}

export function anomaliesSql(rule: QualityRule, table: string): string {
  const { name, column, finite } = fields(rule, table)
  if (rule.kind === 'variation')
    throw new Error('La variation compare les totaux de deux versions, sans anomalie par ligne.')
  const predicate = rule.kind === 'unique' ? duplicates(name, column) : condition(rule, column, finite)
  return `SELECT * FROM ${name}\nWHERE ${predicate}\nLIMIT 20`
}
