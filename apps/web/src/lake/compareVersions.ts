import type { LakeResult } from '@trame/execution-contract'
import { lake } from '@/lake/storage'

export type Comparison = {
  previous: number
  count: number
  column: string
  before: string
  after: string
}

// Le flux est inclusif. Agréger la seule version modifiée, sans jointure de
// millions de lignes. La signature tient compte de l'identifiant de chaque
// ligne pour détecter aussi les permutations sur une autre colonne.
function changeQuery(version: number) {
  if (!Number.isSafeInteger(version) || version <= 0) throw new Error('Version invalide.')
  const field = 'COLUMNS(* EXCLUDE (rowid, change_type, snapshot_id))'
  // table_changes apparie toutes les images par jointure. Avec le reçu
  // mono-colonne, il suffit d’agréger les deux flux et vérifier leur cohérence.
  return String.raw`WITH flux AS (
    SELECT *, rowid, snapshot_id, 'update_preimage' AS change_type
    FROM ducklake_table_deletions('lac', 'main', 'donnees', ${version}, ${version})
    UNION ALL
    SELECT *, rowid, snapshot_id, 'update_postimage' AS change_type
    FROM ducklake_table_insertions('lac', 'main', 'donnees', ${version}, ${version})
  ), bilan AS (
    SELECT change_type AS op, count(*) AS nb, bit_xor(hash(rowid)) AS lignes,
           bool_and(snapshot_id IS NOT DISTINCT FROM ${version} AND rowid IS NOT NULL) AS valide,
           struct_pack(
             bas := min(${field})::VARCHAR,
             haut := max(${field})::VARCHAR,
             presents := count(${field}),
             empreinte := bit_xor(hash(hash(rowid, ${field})))
           ) AS "c_\0"
    FROM flux
    GROUP BY change_type
  ), champs AS (
    UNPIVOT bilan ON COLUMNS('^c_') INTO NAME cle VALUE infos
  )
  SELECT a.nb, substr(a.cle, 3) AS champ, a.infos.bas AS avant, b.infos.bas AS apres
  FROM champs a JOIN champs b USING (cle, nb, lignes)
  WHERE a.op = 'update_preimage' AND b.op = 'update_postimage'
    AND a.valide AND b.valide AND (SELECT count(*) FROM bilan) = 2
    AND a.infos IS DISTINCT FROM b.infos
  QUALIFY count(*) OVER () = 1 AND avant IS DISTINCT FROM apres
    AND a.infos.bas IS NOT DISTINCT FROM a.infos.haut AND a.infos.presents IN (0, a.nb)
    AND b.infos.bas IS NOT DISTINCT FROM b.infos.haut AND b.infos.presents = b.nb`
}

// Ne pas arrondir un décimal ni un identifiant numérique long dans JavaScript.
function display(value: string | null): string {
  if (value === null) return 'Valeur manquante (NULL)'
  return value || 'Chaîne vide'
}

export async function compareVersions(
  binding: string,
  identity: string,
  table: LakeResult,
  reader: Pick<typeof lake, 'read'> = lake,
): Promise<Comparison> {
  const index = table.versions.indexOf(table.version)
  const previous = table.versions[index + 1]
  if (index < 0 || !previous) throw new Error('Cette version est la première de la table.')
  const sql = changeQuery(table.version)
  // Seul le reçu d'un remplacement unitaire de Trame atteste la nature de
  // l'opération. Les agrégats du flux ne suffisent pas à eux seuls.
  const changed = table.snapshots?.[index]?.changed
  if (!changed || changed > table.total)
    throw new Error('La comparaison nécessite une version créée par « Remplacer une valeur ».')
  if (table.columns.some((column) => /^(rowid|change_type|snapshot_id)$/i.test(column)))
    throw new Error('Une colonne porte un nom réservé à la comparaison des versions.')
  const result = await reader.read(binding, table.version, sql, identity)
  const selected = result.versions.indexOf(table.version)
  const row = result.rows[0]
  if (
    result.version !== table.version ||
    result.versions[selected + 1] !== previous ||
    result.snapshots?.[selected]?.changed !== changed ||
    result.total !== table.total ||
    result.rows.length !== 1 ||
    row.nb !== changed ||
    typeof row.champ !== 'string' ||
    !table.columns.includes(row.champ) ||
    (row.avant !== null && typeof row.avant !== 'string') ||
    typeof row.apres !== 'string' ||
    row.avant === row.apres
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
