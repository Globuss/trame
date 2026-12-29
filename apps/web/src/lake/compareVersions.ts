import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'

export type Comparison = {
  previous: number
  count: number
  column: string
  before: string
  after: string
}

// Le formulaire valide un seul UPDATE par instantané. Le flux est inclusif,
// donc pour comparer deux versions consécutives on ne lit que la seconde.
// Compter les images après écriture, puis apparier un exemple par rowid.
// Les valeurs inchangées restent dans DuckLake, même pour une table très large.
function changeQuery(version: number) {
  if (!Number.isSafeInteger(version) || version <= 0) throw new Error('Version invalide.')
  const changes = `lac.table_changes('donnees', ${version}, ${version})`
  return `WITH bilan AS (
    SELECT count(*) FILTER (WHERE change_type = 'update_postimage') AS nb,
           min(rowid) FILTER (WHERE change_type = 'update_postimage') AS exemple
    FROM ${changes}
  ), images AS (
    SELECT b.nb, trame_image.change_type AS op, to_json(trame_image) AS ligne
    FROM bilan b JOIN ${changes} trame_image ON b.exemple = trame_image.rowid
  )
  SELECT nb, j.key AS champ,
    max(j.value::VARCHAR) FILTER (WHERE op = 'update_preimage') AS avant,
    max(j.value::VARCHAR) FILTER (WHERE op = 'update_postimage') AS apres
  FROM images i, json_each(i.ligne) j
  WHERE j.key NOT IN ('rowid', 'change_type', 'snapshot_id')
  GROUP BY nb, champ
  HAVING avant IS DISTINCT FROM apres`
}

// Ne pas arrondir un décimal ni un identifiant numérique long dans JavaScript.
function display(value: string): string {
  if (!value.startsWith('"')) return value
  return JSON.parse(value) || 'Chaîne vide'
}

export async function compareVersions(
  binding: string,
  identity: string,
  table: LakeResult,
): Promise<Comparison> {
  const index = table.versions.indexOf(table.version)
  const previous = table.versions[index + 1]
  if (index < 0 || !previous) throw new Error('Cette version est la première de la table.')
  const result = await lake.read(binding, table.version, changeQuery(table.version), identity)
  const row = result.rows[0]
  if (
    result.version !== table.version ||
    result.versions[result.versions.indexOf(result.version) + 1] !== previous ||
    result.rows.length !== 1 ||
    typeof row.nb !== 'number' ||
    !Number.isSafeInteger(row.nb) ||
    row.nb < 1 ||
    row.nb > table.total ||
    typeof row.champ !== 'string' ||
    !table.columns.includes(row.champ) ||
    typeof row.avant !== 'string' ||
    typeof row.apres !== 'string'
  )
    throw new Error('Impossible de vérifier le détail de cette modification.')
  return {
    previous,
    count: row.nb,
    column: row.champ,
    before: display(row.avant),
    after: display(row.apres),
  }
}
