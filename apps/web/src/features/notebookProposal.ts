import { parseNotebook, parseParameter, type Notebook } from '@trame/domain'
import { cellLanguages } from '@trame/execution-contract'

export const rustInstructions =
  'Écris le corps d’une fonction Rust sans fn main. Les entrées sont dans inputs["nom"] au format serde_json::Value. Termine par une expression sans point-virgule. Utilise json! pour les objets et les tableaux.'

export const sampleNotebook = {
  title: 'Ventes fictives',
  cells: [
    {
      name: 'objectif',
      type: 'markdown',
      source: 'Comparer deux mois de ventes fictives.',
      dependsOn: [],
    },
    {
      name: 'ventes',
      type: 'data',
      source: [
        { mois: 'Mai', total: 42 },
        { mois: 'Juin', total: 60 },
      ],
      dependsOn: [],
    },
    {
      name: 'bilan',
      type: 'sql',
      source: 'SELECT SUM(total) AS montant FROM ventes',
      dependsOn: ['ventes'],
    },
    {
      name: 'evolution',
      type: 'chart',
      source: { kind: 'bar', title: 'Ventes', x: 'mois', y: 'total', unit: '€', compare: '' },
      dependsOn: ['ventes'],
    },
  ],
}

export function notebookPrompt(instruction: string) {
  return [
    'Crée un carnet Trame autonome. Renvoie uniquement un JSON valide avec 1 à 10 cellules courtes. Suis cet exemple de format.',
    JSON.stringify(sampleNotebook),
    'Les noms sont uniques, en minuscules ASCII, sans espace. dependsOn liste les noms des cellules utilisées comme variables ou tables.',
    'markdown (texte sans HTML) et data (tableau JSON d’objets simples) n’ont aucune dépendance. Pour chart, reprends le format de l’exemple avec une seule source et le type bar ou line.',
    'Pour un réglage, utilise parameter sans dépendance et une source comme {"kind":"range","label":"Seuil","value":48,"min":0,"max":120,"step":1}. Référence le paramètre seuil avec {{seuil}} dans le Markdown, (SELECT value FROM seuil) en SQL ou son nom en code. Déclare-le dans dependsOn du code ou du SQL.',
    'Utilise sql (SQLite), python standard, javascript ou typescript synchrones. Termine les scripts par une expression sérialisable en JSON, sans return global.',
    'Si la consigne demande explicitement Rust, utilise le type rust avec Podman. ' + rustInstructions,
    'Si la consigne demande le langage R, utilise le type r avec Podman et termine par une valeur ou un data.frame.',
    'Pas de réseau, de fichier externe, d’installation ni de résultat calculé. Signale les données fictives.',
    instruction,
  ].join('\n\n')
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasOnly(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).every((key) => keys.includes(key))
}

function jsonValue(source: unknown) {
  if (typeof source !== 'string') return source
  try {
    return JSON.parse(source) as unknown
  } catch {
    return undefined
  }
}

function simpleRow(value: unknown) {
  return (
    record(value) &&
    Object.values(value).every(
      (item) =>
        item === null || typeof item === 'string' || typeof item === 'boolean' || Number.isFinite(item),
    )
  )
}

function normalizeSource(type: unknown, source: unknown, inputs: unknown, index: number): string {
  const prefix = 'Dans la cellule ' + (index + 1) + ', '
  if (type === 'parameter') {
    const config = jsonValue(source)
    if (!record(config) || !hasOnly(config, ['label', 'kind', 'value', 'options', 'min', 'max', 'step']))
      throw new Error(prefix + 'le paramètre est invalide.')
    const text = JSON.stringify(config)
    parseParameter(text)
    return text
  }
  if (type === 'data') {
    const rows = jsonValue(source)
    if (!Array.isArray(rows) || !rows.every(simpleRow)) {
      throw new Error(prefix + 'les données doivent former un tableau d’objets simples.')
    }
    return JSON.stringify(rows, null, 2)
  }
  if (type === 'chart') {
    const chart = jsonValue(source)
    if (
      !Array.isArray(inputs) ||
      inputs.length !== 1 ||
      !record(chart) ||
      !hasOnly(chart, ['title', 'kind', 'x', 'y', 'compare', 'unit']) ||
      (chart.kind !== 'line' && chart.kind !== 'bar') ||
      !['x', 'y'].every((k) => typeof chart[k] === 'string' && chart[k].trim()) ||
      Object.values(chart).some((value) => typeof value !== 'string')
    ) {
      throw new Error(prefix + 'le graphique exige une entrée, les axes x et y et un type bar ou line.')
    }
    return JSON.stringify({ title: '', compare: '', unit: '', ...chart }, null, 2)
  }
  if (type !== 'markdown' && !cellLanguages.some((language) => language === type)) {
    throw new Error(prefix + 'ce type n’est pas pris en charge.')
  }
  if (typeof source !== 'string' || !source.trim()) throw new Error(prefix + 'le contenu est manquant.')
  return source
}

/** La même validation précède l’aperçu d’une réponse manuelle et celle d’un modèle. */
export function parseProposal(raw: string): Notebook {
  if (raw.length > 24_000) throw new Error('La proposition dépasse 24 000 caractères.')
  const fenced = /^\s*```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(raw)
  const value = jsonValue(fenced ? fenced[1] : raw)
  if (
    !record(value) ||
    !hasOnly(value, ['title', 'cells']) ||
    typeof value.title !== 'string' ||
    !value.title.trim() ||
    !Array.isArray(value.cells)
  ) {
    throw new Error('Un objet JSON avec un titre « title » et une liste « cells » est attendu.')
  }
  if (value.cells.length < 1 || value.cells.length > 10) throw new Error('Prévoyez de 1 à 10 cellules.')
  const cells = value.cells.map((cell: unknown, index: number) => {
    if (!record(cell) || !hasOnly(cell, ['type', 'name', 'source', 'dependsOn'])) {
      throw new Error(
        'Dans la cellule ' +
          (index + 1) +
          ', seuls les champs type, name, source et dependsOn sont acceptés.',
      )
    }
    const { name, type, source, dependsOn } = cell
    return { id: name, name, type, source: normalizeSource(type, source, dependsOn, index), dependsOn }
  })
  // Seul le navigateur choisit l’identité et la date. Le domaine vérifie aussi le graphe.
  return parseNotebook(
    JSON.stringify({
      schemaVersion: 1,
      id: crypto.randomUUID(),
      title: value.title.trim(),
      updatedAt: new Date().toISOString(),
      cells,
    }),
  )
}
