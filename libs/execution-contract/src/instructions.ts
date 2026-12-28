import type { KernelLanguage } from './index'

// Contraintes des moteurs communes aux consignes copiées et aux demandes de l’API.
const rust =
  'Pour Rust (Podman uniquement), écris le corps du calcul sans fn main. Lis les entrées dans inputs["nom"] (Value). Termine par une expression sans point-virgule, par exemple json!({"total": 42}). Bibliothèque standard, Value et json! uniquement.'
const python =
  'En Python, privilégie la bibliothèque standard. Au besoin, les environnements fournis permettent aussi import numpy as np et import pandas as pd. Termine par une expression compatible JSON ou un DataFrame pandas.'

export const cellInstructions: Record<KernelLanguage | 'markdown', string> = {
  markdown: 'Écris en Markdown sans HTML brut.',
  sql: 'Écris une requête SQLite. Les entrées tabulaires portent le nom de leur bloc. Donne un nom unique à chaque colonne.',
  duckdb:
    'Écris une requête DuckDB sur les tables liées en mémoire, sans extension externe. Les tables portent le nom de leur bloc. Donne un nom unique à chaque colonne.',
  rust,
  r: 'Écris en R de base. Termine par une valeur compatible avec JSON ou un data.frame à colonnes nommées.',
  python,
  javascript:
    'Écris en JavaScript synchrone, sans modules. Termine par une expression sérialisable en JSON, sans return global.',
  typescript:
    'Écris en TypeScript synchrone, sans modules. Termine par une expression sérialisable en JSON, sans return global.',
}

export const notebookInstructions = [
  'Type sql pour SQLite par défaut. Pour DuckDB, garde le type sql et ajoute "engine":"duckdb" sur la cellule. Interroge les tables liées en mémoire, sans extension externe.',
  'Types python, javascript et typescript synchrones. Source textuelle sans délimiteurs Markdown. Termine les scripts JS et TS par une expression sérialisable en JSON, sans return global.',
  python,
  'Type rust uniquement sur demande explicite. ' + rust,
  'Type r uniquement sur demande explicite de R avec Podman. Termine par une valeur compatible JSON ou un data.frame.',
  'Type chart avec une seule dépendance tabulaire et un objet source de la forme {"kind":"bar","title":"Ventes","x":"mois","y":"total","compare":"","unit":"€","indicator":"sum"}. Utilise bar ou line. indicator accepte sum, average, last (dernière ligne) ou none.',
]
