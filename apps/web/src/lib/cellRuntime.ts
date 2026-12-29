import { linkedFormat, linkedLabel, parseParameter, type Cell } from '@trame/domain'
import { linkedFileFormat } from '@trame/execution-contract'
import type { KernelResult } from '@trame/kernels'
import type { ExecutionPort } from '@/runners/application/execution'
import type { Output } from './session'
import type { CalculationPlan } from './executionPlan'
import { resolveFunctions } from './resolveFunctions'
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
      throw new Error(
        'Choisissez un fichier CSV, TSV, Excel, JSON, GeoJSON ou SQLite pour remplir « ' +
          cell.name +
          ' ».',
      )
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
  const name = 'source_' + linkedFileFormat(file.name)
  return kernels.run('duckdb', 'SELECT * FROM ' + name + ' LIMIT 50', {}, false, undefined, {
    [name]: file,
  })
}

function cellInputs(
  cell: Cell,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
  attachments: ReadonlyMap<string, File>,
  sql?: CalculationPlan['sql'],
) {
  const bindings = resolveFunctions(cell, cells, results)
  // Une liaison de fonction ne donne pas accès à la valeur de sortie du producteur.
  const functionInputs = new Set(bindings.map((b) => b.cellId))
  const files: Record<string, File> = {}
  for (const dep of cell.dependsOn) {
    const input = cells.get(dep)!
    if (input.view || results[dep]?.view)
      throw new Error(
        'Une vue DuckDB nécessite une requête DuckDB. Interrogez « ' +
          input.name +
          ' » en SQL avant de transmettre son résultat.',
      )
    if (input.lakeId && cell.type === 'python')
      throw new Error(
        'Pour lire la table versionnée « ' +
          input.name +
          ' » dans Python, créez une cellule SQL DuckDB, activez « Utiliser comme vue » et liez cette vue avec @.',
      )
    if (input.lakeId) throw new Error('Utilisez une requête DuckDB pour lire la table versionnée.')
    if (!linkedFormat(input)) continue
    const file = attachments.get(dep)
    if (!file || (cell.engine !== 'duckdb' && cell.type !== 'python'))
      throw new Error('Reliez le fichier ' + linkedLabel(input) + ' « ' + input.name + ' » à DuckDB.')
    files[input.name] = file
  }
  const inputs = Object.fromEntries(
    cell.dependsOn
      .filter((dep) => !functionInputs.has(dep) && !linkedFormat(cells.get(dep)))
      .map((dep) => {
        const input = cells.get(dep)!
        const value = results[dep]?.value
        return [input.name, cell.type === 'sql' && input.type === 'parameter' ? [{ value }] : value]
      }),
  )
  if (sql) Object.assign(inputs, sql.values)
  return { inputs, files, bindings }
}

export function runCell(
  { cell, sql, relation }: CalculationPlan,
  cells: ReadonlyMap<string, Cell>,
  results: Record<string, Output>,
  attachments: ReadonlyMap<string, File>,
  kernels: ExecutionPort,
  interactive: boolean,
  signal?: AbortSignal,
): KernelResult | Promise<KernelResult> {
  const { inputs, files, bindings } = cellInputs(cell, cells, results, attachments, sql)
  if (relation) {
    if (interactive || !kernels.runWithRelation)
      throw new Error(
        'Pour lire une vue DuckDB en Python, choisissez un profil Podman compatible en mode reproductible.',
      )
    if ('projection' in relation)
      return kernels.runWithRelation(cell.source, inputs, relation.projection, {}, signal)
    const { name, query } = relation
    const leaves = cellInputs(query.cell, cells, results, attachments, query)
    return kernels.runWithRelation(
      cell.source,
      inputs,
      { name, source: query.cell.source, inputs: leaves.inputs },
      leaves.files,
      signal,
    )
  }
  if (cell.type === 'quality') throw new Error('Le contrôle nécessite une requête DuckDB.')
  if (cell.type === 'markdown') throw new Error('Une note ne contient pas de calcul.')
  if (linkedFormat(cell)) {
    const file = attachments.get(cell.id)
    if (!file) throw new Error('Reliez un fichier ' + linkedLabel(cell) + ' à « ' + cell.name + ' ».')
    return previewFile(kernels, file)
  }
  if (cell.engine === 'duckdb')
    return kernels.run('duckdb', cell.source, inputs, false, undefined, files, sql?.allowPreview, signal)
  if (cell.type === 'python' && Object.keys(files).length)
    return kernels.run('python', cell.source, inputs, false, undefined, files)
  if (cell.type === 'chart' || cell.type === 'data' || cell.type === 'parameter')
    return nativeResult(cell, Object.values(inputs)[0])
  if (bindings.length) return kernels.run(cell.type, cell.source, inputs, interactive, bindings)
  if (interactive) return kernels.run(cell.type, cell.source, inputs, true)
  return kernels.run(cell.type, cell.source, inputs)
}
