export const parameterKinds = {
  number: 'Nombre',
  range: 'Curseur',
  text: 'Texte',
  date: 'Date',
  select: 'Liste',
  checkbox: 'Case à cocher',
} as const
export type Parameter = {
  label: string
  kind: keyof typeof parameterKinds
  value: string | boolean | number
  min?: number
  max?: number
  step?: number
  options?: string[]
}
export function defaultParameter(
  kind: Parameter['kind'] = 'number',
  label = 'Mon paramètre',
): Parameter {
  switch (kind) {
    case 'range':
      return { label, kind, value: 50, min: 0, max: 100, step: 1 }
    case 'select':
      return { label, kind, value: 'A', options: ['A', 'B'] }
    case 'date':
      return { label, kind, value: new Date().toISOString().slice(0, 10) }
    default:
      return { label, kind, value: kind === 'number' ? 0 : kind === 'text' ? '' : false }
  }
}

export function parseParameter(source: string): Parameter {
  let config
  try {
    config = JSON.parse(source)
  } catch {
    throw new Error('Paramètre illisible.')
  }
  if (
    !config ||
    typeof config.kind !== 'string' ||
    !Object.hasOwn(parameterKinds, config.kind) ||
    typeof config.label !== 'string' ||
    !config.label.trim() ||
    config.label.length > 120
  )
    throw new Error('Indiquez un libellé et un type de paramètre valides.')
  const { kind, value, min, max, step, options } = config
  if (kind !== 'select' && options !== undefined)
    throw new Error('Les choix sont réservés aux paramètres de type liste.')
  const validText = typeof value === 'string' && value.length <= 4000
  if (
    (kind === 'checkbox' && typeof value !== 'boolean') ||
    ((kind === 'number' || kind === 'range') && !Number.isFinite(value)) ||
    (['text', 'date', 'select'].includes(kind) && !validText)
  )
    throw new Error('Valeur incompatible avec le type du paramètre.')
  if (
    kind === 'range' &&
    (![min, max, step].every(Number.isFinite) ||
      min >= max ||
      step <= 0 ||
      value < min ||
      value > max ||
      Math.abs((value - min) / step - Math.round((value - min) / step)) > 1e-7)
  )
    throw new Error('Vérifiez les bornes, le pas et la valeur du curseur.')
  if (
    kind === 'select' &&
    (!Array.isArray(options) ||
      options.length > 100 ||
      !options.includes(value) ||
      new Set(options).size !== options.length ||
      options.some((opt) => typeof opt !== 'string' || !opt.trim() || opt.length > 120))
  )
    throw new Error('Saisissez de 1 à 100 choix distincts et sélectionnez une valeur.')
  if (
    kind === 'date' &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value)
  )
    throw new Error('Date invalide.')
  return config
}
