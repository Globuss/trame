import type { Cell } from './types'

const kinds = ['required', 'unique', 'minimum', 'maximum', 'allowed', 'variation'] as const

export type QualityRule = {
  kind: (typeof kinds)[number]
  column: string
  severity: 'warning' | 'error'
  threshold?: number
  values?: string[]
}

export const defaultQuality: QualityRule = Object.freeze({
  kind: 'required',
  column: '',
  severity: 'warning',
})

export function isQualitySource(cell: Cell): boolean {
  return !['markdown', 'parameter', 'chart', 'quality'].includes(cell.type)
}

function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= limit && !/[\0\ud800-\udfff]/u.test(value)
}

// Une règle peut être enregistrée en cours de saisie. Seule son exécution
// exige la colonne, la borne ou la liste de valeurs complète.
export function validateQuality(rule: QualityRule) {
  if (
    !rule ||
    !kinds.includes(rule.kind) ||
    !['warning', 'error'].includes(rule.severity) ||
    !validText(rule.column, 512) ||
    Object.keys(rule).some((k) => !['kind', 'column', 'severity', 'threshold', 'values'].includes(k))
  )
    throw new Error('Contrôle qualité invalide. Vérifiez la règle, la colonne et la gravité.')
  const { kind, threshold, values } = rule
  if (
    threshold !== undefined &&
    (!['minimum', 'maximum', 'variation'].includes(kind) ||
      !Number.isFinite(threshold) ||
      Math.abs(threshold) > Number.MAX_SAFE_INTEGER ||
      (kind === 'variation' && threshold < 0))
  )
    throw new Error('Seuil du contrôle qualité invalide.')
  if (
    values !== undefined &&
    (kind !== 'allowed' ||
      !Array.isArray(values) ||
      values.length > 100 ||
      new Set(values).size !== values.length ||
      values.some((v) => !validText(v, 120)))
  )
    throw new Error('Indiquez au plus 100 valeurs distinctes de 120 caractères maximum.')
  return rule
}

export function parseQuality(source: string): QualityRule {
  let rule
  try {
    rule = JSON.parse(source)
  } catch {
    throw new Error('Contrôle qualité illisible.')
  }
  return validateQuality(rule)
}
