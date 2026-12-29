import type { LogicalType } from '@trame/domain'

export const typeLabels = {
  integer: 'Entier',
  decimal: 'Décimal',
  number: 'Nombre',
  boolean: 'Booléen',
  text: 'Texte',
  binary: 'Binaire',
  date: 'Date',
  time: 'Heure',
  timestamp: 'Date et heure',
  list: 'Liste',
  object: 'Objet',
  mixed: 'Mixte',
  unknown: 'Indéterminé',
} satisfies Record<LogicalType, string>

// Libellés de lecture uniquement. Requêtes, édition, tri et CSV utilisent les clés originales.
const words = new Map([
  ['id', 'ID'],
  ['ca', 'CA'],
  ['ht', 'HT'],
  ['ttc', 'TTC'],
  ['tva', 'TVA'],
  ['evolution', 'évolution'],
  ['synthese', 'synthèse'],
  ['temperatures', 'températures'],
  ['mediane', 'médiane'],
  ['resultat', 'résultat'],
  ['requete', 'requête'],
  ['quantite', 'quantité'],
  ['annee', 'année'],
  ['reference', 'référence'],
  ['references', 'références'],
  ['controle', 'contrôle'],
  ['unicite', 'unicité'],
  ['renseignes', 'renseignés'],
  ['negatifs', 'négatifs'],
])

export function readable(name: string) {
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name)) return name
  const label = name
    .replace(/^a_/, 'à_')
    .replace(/_pct$/, '_(%)')
    .split('_')
    .map((chunk) => words.get(chunk) ?? chunk)
    .join(' ')
  return label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1)
}

export function columnLabels(columns: readonly { name: string }[]) {
  const labels = columns.map(({ name }) => readable(name))
  // Deux titres identiques rendraient le tri et le choix d'une série ambigus.
  if (new Set(labels).size !== columns.length) return columns.map(({ name }) => name)
  return labels
}
