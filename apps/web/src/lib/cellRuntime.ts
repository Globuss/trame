import { parseParameter, type Cell } from '@trame/domain'
import type { KernelResult } from '@trame/kernels'
import type { ExecutionPort, RunnerProfile } from '@/runners/application/execution'
import type { Output } from './session'
import { asTable } from './tabular'

export function chartConfig(cell: Cell) {
  const obj = JSON.parse(cell.source)
  if (
    !obj ||
    ['title', 'x', 'y', 'unit', 'compare', 'kind'].some((k) => typeof obj[k] !== 'string') ||
    !['line', 'bar'].includes(obj.kind) ||
    (obj.indicator !== undefined && !['sum', 'average', 'last', 'none'].includes(obj.indicator))
  )
    throw new Error('Configuration du graphique invalide.')
  return { indicator: 'sum', ...obj } as {
    title: string
    x: string
    y: string
    unit: string
    compare: string
    kind: 'line' | 'bar'
    indicator?: 'sum' | 'average' | 'last' | 'none'
  }
}
export function nativeResult(cell: Cell, input: unknown): KernelResult {
  if (cell.type === 'parameter') return { value: parseParameter(cell.source).value, stdout: '' }
  if (cell.type === 'data') {
    if (!cell.source.trim())
      throw new Error('Choisissez un fichier CSV ou Excel pour remplir « ' + cell.name + ' ».')
    const value = JSON.parse(cell.source)
    if (
      !Array.isArray(value) ||
      value.some((row) => !row || Array.isArray(row) || typeof row !== 'object')
    )
      throw new Error('Données attendues sous forme de liste d’objets JSON.')
    return { value, stdout: '' }
  }
  const { x, y, compare } = chartConfig(cell)
  const rows = asTable(input)
  if (!rows?.length || !x || !y)
    throw new Error('Choisissez une source, un axe et une série dans les réglages du graphique.')
  if (rows.length > 1000) throw new Error('Limitez le résultat à 1 000 lignes avant de le tracer.')
  if (
    rows.some(
      (row) => row[x] == null || !Number.isFinite(row[y]) || (compare && !Number.isFinite(row[compare])),
    )
  )
    throw new Error('Vérifiez les colonnes du graphique. Les séries doivent être numériques.')
  return { value: rows, stdout: '' }
}

export function previewFile(kernels: ExecutionPort, file: File) {
  return kernels.run('duckdb', 'SELECT * FROM source_parquet LIMIT 50', {}, false, undefined, {
    source_parquet: file,
  })
}

export function checkProfile(cell: Cell, profile: RunnerProfile) {
  if (cell.bindings?.length)
    throw new Error(
      'Les appels de fonctions entre langages nécessitent le navigateur. Vérifiez « ' +
        cell.name +
        ' ».',
    )
  const language = cell.parquet || cell.engine === 'duckdb' ? 'duckdb' : cell.type
  if (language === 'chart' || language === 'markdown' || language === 'parameter' || language === 'data')
    return
  if (!profile.languages.includes(language))
    throw new Error(
      'Le profil « ' +
        profile.label +
        ' » ne propose pas le moteur ' +
        language +
        ' requis par « ' +
        cell.name +
        ' ».',
    )
}

export function runCell(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
  attachments: ReadonlyMap<string, File>,
  kernels: ExecutionPort,
  interactive: boolean,
  snapshots?: Record<string, unknown>,
): KernelResult | Promise<KernelResult> {
  const bindings = (cell.bindings ?? []).map((binding) => {
    const producer = cells.get(binding.cellId)!
    const output = results[producer.id]
    if (
      producer.type !== 'python' ||
      output?.stale ||
      output?.error ||
      !output?.functions?.some((fn) => fn.name === binding.name)
    )
      throw new Error(
        'La fonction « ' +
          binding.name +
          ' » n’est plus disponible dans « ' +
          producer.name +
          ' ». Vérifiez la liaison.',
      )
    return { ...binding, source: producer.source }
  })
  // Une liaison de fonction ne donne pas accès à la valeur de sortie du producteur.
  const functionInputs = new Set(bindings.map((b) => b.cellId))
  const files: Record<string, File> = {}
  for (const dep of cell.dependsOn) {
    const input = cells.get(dep)!
    if (!input.parquet) continue
    const file = attachments.get(dep)
    if (!file || cell.engine !== 'duckdb')
      throw new Error('Reliez le fichier Parquet « ' + input.name + ' » à DuckDB.')
    files[input.name] = file
  }
  const inputs = Object.fromEntries(
    cell.dependsOn
      .filter((dep) => !functionInputs.has(dep) && !cells.get(dep)?.parquet)
      .map((dep) => {
        const input = cells.get(dep)!
        const value = results[dep]?.value
        return [input.name, cell.type === 'sql' && input.type === 'parameter' ? [{ value }] : value]
      }),
  )
  if (snapshots) Object.assign(inputs, snapshots)
  if (cell.type === 'markdown') throw new Error('Une note ne contient pas de calcul.')
  const parquet = attachments.get(cell.id)
  if (cell.parquet && !parquet) throw new Error('Reliez un fichier Parquet à « ' + cell.name + ' ».')
  if (cell.parquet && parquet) return previewFile(kernels, parquet)
  if (cell.engine === 'duckdb')
    return kernels.run('duckdb', cell.source, inputs, false, undefined, files)
  if (cell.type === 'chart' || cell.type === 'data' || cell.type === 'parameter')
    return nativeResult(cell, Object.values(inputs)[0])
  if (bindings.length) return kernels.run(cell.type, cell.source, inputs, interactive, bindings)
  if (interactive) return kernels.run(cell.type, cell.source, inputs, true)
  return kernels.run(cell.type, cell.source, inputs)
}
