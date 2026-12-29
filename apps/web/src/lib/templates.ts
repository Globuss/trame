import type { Cell, CellType, Notebook, QualityRule } from '@trame/domain'
import { isValidCellName } from '@trame/domain'

export const types: Record<CellType, string> = {
  markdown: 'Markdown',
  data: 'Données',
  parameter: 'Paramètre',
  sql: 'SQL',
  python: 'Python',
  r: 'R',
  rust: 'Rust',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  chart: 'Graphique',
  quality: 'Contrôle qualité',
}

export function makeCell(type: CellType, name: string, source: string, dependsOn: string[] = []): Cell {
  return { id: crypto.randomUUID(), type, name, source, dependsOn }
}
export function freshName(doc: Notebook, raw: string) {
  const base = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48)
  const name = isValidCellName(base) && !base.startsWith('sqlite_') ? base : 'table_' + (base || '1')
  let n = 1,
    unique = name
  while (doc.cells.some((c) => c.name === unique)) unique = name + '_' + ++n
  return unique
}
export function blank(title = 'Sans titre', cells: Cell[] = []): Notebook {
  return { id: crypto.randomUUID(), title, cells, updatedAt: new Date().toISOString(), schemaVersion: 1 }
}
export function suggestChart(rows: Record<string, unknown>[] | null) {
  const keys = Object.keys(rows?.[0] ?? {})
  const numeric = keys.filter((k) => rows?.every((r) => Number.isFinite(r[k])))
  const x = keys.find((k) => !numeric.includes(k) && rows?.every((r) => r[k] != null)) ?? keys[0] ?? ''
  const y = numeric.find((k) => k !== x) ?? ''
  const title = y.replaceAll('_', ' ')
  return {
    title: title ? title[0].toLocaleUpperCase('fr-FR') + title.slice(1) : 'Mon graphique',
    x,
    y,
    compare: '',
    unit: '',
    kind: 'bar',
  }
}
const dataCell = (name: string, rows: object[]) => makeCell('data', name, JSON.stringify(rows, null, 2))
export const businessExamples = [salesExample, deliveryExample, qualityExample] as const

export function examples(): Notebook[] {
  return [
    ...businessExamples.map((create) => create()),
    ...languageExamples(),
    stockExample(),
    rustFunctionsExample(),
  ]
}

function salesExample() {
  const months = [
    'Jan.',
    'Fév.',
    'Mars',
    'Avr.',
    'Mai',
    'Juin',
    'Juil.',
    'Août',
    'Sept.',
    'Oct.',
    'Nov.',
    'Déc.',
  ]
  const values = [18250, 22600, 20800, 29200, 24800, 33600, 37200, 32500, 39400, 36300, 45200, 49600]
  const last = [13800, 16800, 15400, 20900, 18500, 25400, 28300, 24100, 27300, 30400, 34500, 37900]
  const sales = dataCell(
    'ventes',
    months.map((mois, i) => ({ mois, ca_2026: values[i], ca_2025: last[i] })),
  )
  const revenue = makeCell(
    'chart',
    'evolution',
    JSON.stringify({
      title: 'Chiffre d’affaires',
      x: 'mois',
      y: 'ca_2026',
      compare: 'ca_2025',
      unit: '€',
      kind: 'line',
    }),
    [sales.id],
  )
  const best = makeCell(
    'sql',
    'meilleurs_mois',
    `SELECT mois, ca_2026, ca_2025,
       ROUND((ca_2026 * 1.0 / ca_2025 - 1) * 100, 1) AS hausse_pct
FROM ventes
ORDER BY ca_2026 DESC
LIMIT 3;`,
    [sales.id],
  )
  return blank('Analyse des ventes', [
    makeCell('markdown', 'introduction', 'Chiffre d’affaires mensuel de 2026 comparé à 2025.'),
    revenue,
    sales,
    best,
    makeCell(
      'python',
      'synthese',
      `premier = meilleurs_mois[0]
print(f"Meilleur mois : {premier['mois']}")
premier["ca_2026"]`,
      [best.id],
    ),
  ])
}

function deliveryExample() {
  const orders = dataCell('commandes', [
    { id: 1841, fournisseur: 'Atelier Orme', retard_h: 90 },
    { id: 1842, fournisseur: 'Lignes & Bois', retard_h: 66 },
    { id: 1843, fournisseur: 'Studio Nord', retard_h: 64 },
    { id: 1844, fournisseur: 'Maison Alba', retard_h: 55 },
    { id: 1845, fournisseur: 'Papier Lune', retard_h: 42 },
    { id: 1846, fournisseur: 'Épure', retard_h: 99 },
    { id: 1847, fournisseur: 'Rive Sud', retard_h: 36 },
    { id: 1848, fournisseur: 'Kanso', retard_h: 58 },
  ])
  const status = dataCell(
    'suivi',
    [1841, 1842, 1844, 1845, 1846, 1847, 1848].map((id) => ({
      id,
      etat: id === 1846 ? 'Litige' : id >= 1847 ? 'Livrée' : 'En transit',
    })),
  )
  const params = makeCell(
    'parameter',
    'seuil',
    JSON.stringify({
      kind: 'range',
      label: 'Retard maximal accepté (heures)',
      value: 48,
      min: 0,
      max: 120,
      step: 1,
    }),
  )
  const late = makeCell(
    'sql',
    'a_relancer',
    `SELECT id, fournisseur, retard_h
FROM commandes JOIN suivi USING (id)
WHERE retard_h > (SELECT value FROM seuil)
  AND etat = 'En transit'
ORDER BY retard_h DESC;`,
    [orders.id, status.id, params.id],
  )
  return blank('Suivi des livraisons', [
    makeCell(
      'markdown',
      'objectif',
      'Quelles commandes en transit ont plus de **{{seuil}} heures** de retard ? Ajustez le seuil puis actualisez les résultats. Les brouillons restent dans le carnet.',
    ),
    params,
    makeCell('markdown', 'bilan', '**Relances à préparer**\n\n{{a_relancer}}'),
    late,
    makeCell('sql', 'sans_suivi', 'SELECT * FROM commandes WHERE id NOT IN (SELECT id FROM suivi);', [
      orders.id,
      status.id,
    ]),
    makeCell(
      'javascript',
      'brouillons',
      `a_relancer.map(c => ({
  commande: c.id,
  message: "Bonjour, pouvez-vous confirmer la livraison n°" + c.id + " ?"
}))`,
      [late.id],
    ),
    orders,
    status,
  ])
}

function qualityExample() {
  const orders = dataCell('commandes', [
    { reference: 'C101', montant: 45 },
    { reference: 'C102', montant: 120 },
    { reference: 'C102', montant: 92 },
    { reference: 'C104', montant: null },
    { reference: 'C105', montant: 30 },
  ])
  const check = (name: string, rule: QualityRule) =>
    makeCell('quality', name, JSON.stringify(rule), [orders.id])
  return blank('Contrôle des commandes', [
    makeCell(
      'markdown',
      'guide',
      'Ces commandes sont-elles prêtes à facturer ? Après le calcul, choisissez **Voir les anomalies** pour retrouver les références en double et les montants manquants ou négatifs.',
    ),
    orders,
    check('unicite_references', { kind: 'unique', column: 'reference', severity: 'error' }),
    check('montants_renseignes', { kind: 'required', column: 'montant', severity: 'warning' }),
    check('montants_non_negatifs', {
      kind: 'minimum',
      column: 'montant',
      severity: 'error',
      threshold: 0,
    }),
  ])
}

function languageExamples() {
  const py = makeCell(
    'python',
    'temperatures',
    '[{"ville": nom, "degres": t} for nom, t in [("Lille", 12), ("Paris", 16), ("Nice", 21)]]',
  )
  const sql = makeCell('sql', 'villes', 'SELECT ville, degres FROM temperatures ORDER BY degres DESC;', [
    py.id,
  ])
  const js = makeCell(
    'javascript',
    'moyenne',
    'villes.reduce((somme, v) => somme + v.degres, 0) / villes.length',
    [sql.id],
  )
  const ts = makeCell(
    'typescript',
    'bulletin',
    `const valeur: number = moyenne
console.log("Moyenne des trois villes")
valeur.toFixed(1) + " °C"`,
    [js.id],
  )
  const prices = makeCell(
    'python',
    'tarifs',
    `def total(prix: int, quantite: int = 1) -> int:
    """Calcule le montant de la commande."""
    return prix * quantite`,
  )
  const bill = makeCell(
    'typescript',
    'commande',
    `const montant: number = total(150, 4)
if (montant !== 600) throw new Error("Montant attendu : 600")
montant`,
    [prices.id],
  )
  bill.bindings = [{ cellId: prices.id, name: 'total', alias: 'total' }]
  return [
    blank('Atelier multilangage', [
      makeCell(
        'markdown',
        'guide',
        'Python crée un tableau, SQL le trie puis JavaScript calcule la moyenne. TypeScript affiche le résultat. Utilisez **Tout exécuter** pour tester la chaîne.',
      ),
      py,
      sql,
      js,
      ts,
    ]),
    blank('De Python à TypeScript', [
      makeCell(
        'markdown',
        'principe',
        'Exécutez **commande** pour appeler la fonction Python depuis TypeScript et vérifier le montant obtenu. Modifiez le tarif puis relancez le calcul pour voir le contrôle échouer.',
      ),
      prices,
      bill,
      makeCell(
        'markdown',
        'essai',
        'Pour réutiliser cette fonction, ajoutez une cellule TypeScript, puis tapez `@tot` et choisissez **total()**. Le badge de version permet de retrouver les résultats précédents.',
      ),
    ]),
  ]
}

function rustFunctionsExample() {
  const rust = makeCell(
    'rust',
    'ventes',
    `/// Panier moyen en euros. Un jour sans vente vaut zéro.
pub fn moyenne(montants: &[f64]) -> f64 {
    if montants.is_empty() { return 0.0; }
    montants.iter().sum::<f64>() / montants.len() as f64
}`,
  )
  const ts = makeCell(
    'typescript',
    'controle',
    `const lundi: number = ventes.moyenne([20, 30, 40])
const mardi: number = ventes.moyenne([])

if (lundi !== 30 || mardi !== 0) throw new Error("Vérifiez le calcul du panier moyen.")
lundi`,
    [rust.id],
  )
  ts.bindings = [{ cellId: rust.id, name: 'moyenne', alias: 'ventes.moyenne' }]
  return blank('De Rust à TypeScript', [
    makeCell(
      'markdown',
      'guide',
      'Le panier moyen de lundi doit être de **30 €**. Lancez **Tout exécuter** pour vérifier le calcul et le cas d’une journée sans vente. Pour réutiliser la fonction, tapez `ventes.` dans une nouvelle cellule TypeScript ou JavaScript et choisissez **moyenne**.',
    ),
    rust,
    ts,
  ])
}

function stockExample() {
  const stock = makeCell(
    'parameter',
    'stock',
    JSON.stringify({
      kind: 'range',
      label: 'Stock disponible en unités',
      min: 40,
      max: 120,
      step: 5,
      value: 80,
    }),
  )
  const demand = makeCell(
    'python',
    'demande',
    `# Dix journées fictives, de 7 à 16 ventes
[ventes for ventes in range(7, 17)]`,
  )
  const simulation = makeCell(
    'rust',
    'simulation',
    `let stock = inputs["stock"].as_u64().unwrap();
let ventes: Vec<u64> = inputs["demande"].as_array().unwrap().iter()
    .map(|v| v.as_u64().unwrap()).collect();

// Chaque journée reprend l’une des dix demandes possibles.
let mut depassements = [0u64; 7];
let scenarios = ventes.len().pow(7);
for mut choix in 0..scenarios {
    let mut cumul = 0;
    for compteur in &mut depassements {
        cumul += ventes[choix % ventes.len()];
        choix /= ventes.len();
        if cumul > stock { *compteur += 1; }
    }
}
json!({"scenarios": scenarios, "depassements": depassements})`,
    [stock.id, demand.id],
  )
  const risk = makeCell(
    'typescript',
    'risque',
    `const cas: number[] = simulation.depassements
cas.map((n, i) => ({
  jour: "Jour " + (i + 1),
  risque: Math.round(10000 * n / simulation.scenarios) / 100
}))`,
    [simulation.id],
  )
  const chart = makeCell(
    'chart',
    'prevision',
    JSON.stringify({
      kind: 'bar',
      title: 'Risque de rupture',
      x: 'jour',
      y: 'risque',
      unit: '%',
      compare: '',
      indicator: 'last',
    }),
    [risk.id],
  )
  return blank('Simulation Rust', [
    makeCell(
      'markdown',
      'hypothese',
      'Quel est le risque de manquer de stock en une semaine ? Ajustez le stock, puis lancez le calcul. Chaque jour, les dix niveaux de demande fictifs sont équiprobables et indépendants.',
    ),
    stock,
    chart,
    makeCell(
      'markdown',
      'methode',
      'Python prépare les demandes. Rust examine les dix millions de semaines possibles. TypeScript transforme les comptages en pourcentages pour le graphique.',
    ),
    demand,
    simulation,
    risk,
  ])
}
