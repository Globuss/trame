import { typeLabels } from '../labels'
import {
  affectedCells,
  isQualitySource,
  logicalColumns,
  type Cell,
  type QualityRule,
} from '@trame/domain'
import type { Output } from '@/lib/session'
import { columnsOf } from '@/lib/sql-query'
import { asTable } from '@/lib/tabular'

export const ruleLabels = {
  required: 'Valeurs obligatoires',
  unique: 'Valeurs uniques',
  minimum: 'Minimum autorisé',
  maximum: 'Maximum autorisé',
  allowed: 'Valeurs autorisées',
  variation: 'Variation du total',
} satisfies Record<QualityRule['kind'], string>

const numericHint =
  'Les valeurs non numériques comptent comme des anomalies. Les champs non renseignés sont ignorés.'
export const ruleHints = {
  required:
    'Seuls les champs non renseignés sont signalés. Un texte vide ou des espaces comptent comme une valeur.',
  unique:
    'Chaque répétition après la première compte pour une anomalie. Les champs non renseignés sont ignorés.',
  minimum: numericHint,
  maximum: numericHint,
  allowed: 'Les majuscules et les espaces comptent. Les champs non renseignés sont ignorés.',
  variation:
    'La somme de la colonne est comparée à celle de la version précédente, à la hausse comme à la baisse.',
} satisfies Record<QualityRule['kind'], string>

export function qualitySources(cells: Cell[], id: string) {
  const downstream = new Set(affectedCells({ cells }, id))
  return cells.filter((c) => isQualitySource(c) && !downstream.has(c.id))
}

// Le moteur vérifie la source complète. Le schéma suffit même si l’aperçu est vide.
export function qualityColumns(output?: Output) {
  if (!output || output.stale || output.error) return []
  if (output.schema && !output.schema.truncated)
    return logicalColumns(output.schema).map(({ name, kind }) => ({ name, kind: typeLabels[kind] }))
  return columnsOf(asTable(output.value) ?? [], output.emptySchema)
}
