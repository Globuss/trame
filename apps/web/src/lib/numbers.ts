// Le format français par défaut arrondit à trois décimales. Garder les chiffres
// significatifs du nombre JS et la notation courte des très grands ou petits nombres.
const french = new Intl.NumberFormat('fr-FR', { maximumSignificantDigits: 21 })

export function tableNumber(value: number) {
  const raw = String(value)
  return raw.includes('e') ? raw.replace('.', ',') : french.format(value)
}
