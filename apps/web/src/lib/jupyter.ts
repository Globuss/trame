import {
  parseNotebook,
  serializeNotebook,
  type CellType,
  type Cell,
  type Language,
  type Notebook,
} from '@trame/domain'
import { executionBlocks } from './executionPlan'
import { blank, freshName } from './templates'
import { exportAttachments, importAttachments } from './noteImages'

const languages = new Set<CellType>(['python', 'sql', 'javascript', 'typescript', 'r'])
const maxBytes = 16 * 1024 * 1024

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function language(value: unknown): Language | undefined {
  if (typeof value !== 'string') return
  const key = value.trim().toLowerCase()
  if (/^(?:i?python(?:[23](?:\.\d+)?)?|py|pyodide)$/.test(key)) return 'python'
  if (['deno', 'ts', 'typescript'].includes(key)) return 'typescript'
  if (['rust', 'evcxr'].includes(key)) return 'rust'
  if (['r', 'ir', 'irkernel'].includes(key)) return 'r'
  if (['js', 'javascript', 'node', 'nodejs', 'ijavascript'].includes(key)) return 'javascript'
  if (['sql', 'sqlite', 'sqlite3'].includes(key)) return 'sql'
}

function readSource(value: unknown, index: number): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every((line) => typeof line === 'string')) return value.join('')
  throw new Error(`La cellule Jupyter n° ${index + 1} contient une source illisible.`)
}

function asNote(source: string): string {
  let length = 3
  for (const match of source.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1)
  const fence = '`'.repeat(length)
  return [fence, source, fence].join('\n')
}

/** Aucun code ni aucune sortie Jupyter n'est évalué à l'ouverture. */
export function importJupyter(json: string, filename: string): { doc: Notebook; warnings: string[] } {
  if (json.length > maxBytes || new TextEncoder().encode(json).length > maxBytes) {
    throw new Error('Le fichier Jupyter dépasse 16 Mio.')
  }
  let notebook: Record<string, unknown>
  try {
    notebook = object(JSON.parse(json.replace(/^\uFEFF/, '')))
  } catch {
    throw new Error('Le fichier Jupyter ne contient pas de JSON valide.')
  }
  if (notebook.nbformat !== 4 || !Array.isArray(notebook.cells)) {
    throw new Error('Un carnet Jupyter au format nbformat 4 est attendu.')
  }
  if (notebook.cells.length > 500) throw new Error('Le carnet Jupyter dépasse 500 cellules.')
  const meta = object(notebook.metadata)
  const kernel = object(meta.kernelspec)
  const defaultLanguage = object(meta.language_info).name ?? kernel.language ?? kernel.name
  const trame = object(meta.trame)
  const fromTrame = trame.schemaVersion === 1
  const title = filename.replace(/\.ipynb$/i, '').slice(0, 256) || 'Import Jupyter'
  const doc = blank(title)
  if (fromTrame) {
    // Le domaine valide ces champs et les liens entre cellules après la conversion.
    doc.id = trame.id as string
    doc.title = trame.title as string
    if (trame.cover !== undefined) doc.cover = trame.cover as Notebook['cover']
    doc.updatedAt = trame.updatedAt as string
  }
  const warnings = new Set<string>()
  const ids = new Set<string>()
  for (const [index, raw] of notebook.cells.entries()) {
    const item = object(raw)
    if (item.cell_type !== 'markdown' && item.cell_type !== 'raw' && item.cell_type !== 'code') {
      throw new Error(`Type Jupyter inconnu dans la cellule n° ${index + 1}.`)
    }
    let source = readSource(item.source, index)
    const cellMeta = object(item.metadata)
    const saved = object(cellMeta.trame)
    if (Array.isArray(item.outputs) && item.outputs.length)
      warnings.add('Les sorties Jupyter ont été écartées.')
    const attachments = object(item.attachments)
    const images =
      item.cell_type === 'markdown' ? importAttachments(source, attachments, warnings) : undefined
    if (item.cell_type !== 'markdown' && Object.keys(attachments).length)
      warnings.add('Les pièces jointes restent dans le fichier original.')
    if (fromTrame && saved.id !== undefined) {
      doc.cells.push({
        id: saved.id as string,
        name: saved.name as string,
        dependsOn: saved.dependsOn as string[],
        bindings: saved.bindings as Cell['bindings'],
        engine: saved.engine as Cell['engine'],
        view: saved.view as Cell['view'],
        parquet: saved.parquet as Cell['parquet'],
        delimited: saved.delimited as Cell['delimited'],
        lakeId: saved.lakeId as Cell['lakeId'],
        disabled: saved.disabled as Cell['disabled'],
        images,
        type: saved.type as CellType,
        source,
      })
      ids.add(saved.id as string)
      continue
    }
    let type: CellType = 'markdown'
    if (item.cell_type === 'raw') {
      warnings.add('Les cellules brutes sont conservées en texte Markdown.')
      source = asNote(source)
    } else if (item.cell_type === 'code') {
      const hint = object(cellMeta.vscode).languageId ?? cellMeta.language ?? defaultLanguage
      const magic = source.match(/^\s*%%([a-zA-Z0-9_]+)[ \t]*(?:\r?\n|$)/)
      const detected = magic ? language(magic[1]) : language(hint ?? 'python')
      if (!detected || (!magic && /^\s*(?:%|!)/.test(source))) {
        warnings.add(
          'Les langages et commandes spéciales non pris en charge sont conservés en texte Markdown.',
        )
        source = asNote(source)
      } else {
        type = detected
        if (magic) {
          source = source.slice(magic[0].length)
          warnings.add('Les directives de langage %% reconnues ont été converties en types de cellules.')
        }
        if (!hint && !magic)
          warnings.add('Les cellules sans langage indiqué sont interprétées en Python.')
        warnings.add(
          type === 'rust'
            ? 'Rust requiert un profil Podman compatible. Vérifiez les entrées liées et retirez les directives propres au noyau Jupyter.'
            : type === 'r'
              ? 'R nécessite un profil Podman compatible. Pour partager des variables entre cellules R, activez le mode interactif.'
              : 'Vérifiez les bibliothèques. Pour partager les variables, activez le mode interactif ou reliez les entrées.',
        )
      }
    }
    const id =
      typeof item.id === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(item.id) &&
      !ids.has(item.id) &&
      !Object.hasOwn(Object.prototype, item.id) &&
      item.id !== 'prototype'
        ? item.id
        : crypto.randomUUID()
    ids.add(id)
    const proposedName = typeof cellMeta.name === 'string' ? cellMeta.name.slice(0, 128) : type
    doc.cells.push({ id, type, name: freshName(doc, proposedName), source, images, dependsOn: [] })
  }
  return { doc: parseNotebook(serializeNotebook(doc)), warnings: [...warnings] }
}

/** Un seul noyau Jupyter. Les autres sources restent lisibles en cellules brutes. */
export function exportJupyter(doc: Notebook): string {
  const { cells, ...trame } = JSON.parse(serializeNotebook(doc)) as Notebook
  const blocks = executionBlocks(doc)
  const code = cells.filter((cell) => !blocks.has(cell.id) && languages.has(cell.type))
  const primary = code.some((c) => c.type === 'python') ? 'python' : code[0]?.type
  const deno = primary === 'typescript' || primary === 'javascript'
  const kernelspec =
    primary === 'python'
      ? { name: 'python3', language: 'python', display_name: 'Python 3' }
      : deno
        ? { name: 'deno', language: 'typescript', display_name: 'Deno' }
        : primary === 'r'
          ? { name: 'ir', language: 'R', display_name: 'R' }
          : undefined
  const taken = new Set(cells.map((cell) => cell.id))
  return JSON.stringify({
    nbformat: 4,
    nbformat_minor: 5,
    metadata: {
      trame,
      kernelspec,
      language_info: primary ? { name: kernelspec?.language ?? primary } : undefined,
    },
    cells: cells.map(({ source, images, ...cell }) => {
      let id = cell.id
      while (id.length > 64 || (id !== cell.id && taken.has(id))) id = crypto.randomUUID()
      taken.add(id)
      const runnable =
        !blocks.has(cell.id) &&
        (cell.type === primary || (deno && ['javascript', 'typescript'].includes(cell.type)))
      return {
        id,
        cell_type: cell.type === 'markdown' ? 'markdown' : runnable ? 'code' : 'raw',
        metadata: { name: cell.name, trame: cell },
        ...(images && { attachments: exportAttachments(images) }),
        source,
        ...(runnable && { execution_count: null, outputs: [] }),
      }
    }),
  })
}
