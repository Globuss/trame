import { readFile } from 'node:fs/promises'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { QualityRule } from '@trame/domain'
import { runDuckDB } from '../../../../libs/kernels/src/duckdb'
import { DuckWorker } from '../../../../libs/kernels/src/duckdbWorker.fixture'
import { qualityVerdict } from '@/lib/quality'
import { Session } from '@/lib/session'
import { readTables } from '@/lib/tabular'
import { blank, makeCell, suggestChart } from '@/lib/templates'
import { Report } from './Report'

afterEach(() => vi.unstubAllGlobals())

it('retrouve les frais à vérifier et conserve la somme brute dans le graphique du rapport', async () => {
  vi.stubGlobal('Worker', DuckWorker)
  const file = 'courses-juin.csv'
  const csv = await readFile('exemples/carnet-vierge/participant/' + file, 'utf8')
  const [{ rows }] = await readTables(new File([csv], file))
  const source = makeCell('data', 'courses_juin', JSON.stringify(rows))
  const check = (name: string, rule: QualityRule) =>
    makeCell('quality', name, JSON.stringify(rule), [source.id])
  const references = check('references', { kind: 'unique', column: 'reference', severity: 'error' })
  const services = check('services', { kind: 'required', column: 'service', severity: 'error' })
  const amounts = check('plafond', {
    kind: 'maximum',
    column: 'montant_eur',
    threshold: 100,
    severity: 'warning',
  })
  const config = suggestChart(rows)
  expect(config).toMatchObject({ x: 'reference', y: 'montant_eur' })
  const chart = makeCell('chart', 'frais', JSON.stringify(config), [source.id])
  const note = makeCell('markdown', 'decision', 'Suspendre le remboursement.')
  const doc = blank('Taxis de juin', [source, references, services, amounts, note, chart])
  const session = new Session(doc, false, {
    run(language, sql, inputs) {
      expect(language).toBe('duckdb')
      return runDuckDB(sql, inputs)
    },
    dispose() {},
  })
  await session.run()
  const { results } = session.snapshot()
  for (const cell of [references, services, amounts]) {
    expect(qualityVerdict(results[cell.id].value)).toMatchObject({ total: 36, anomalies: 1 })
  }
  const inspect = (id: string) => session.inspectAnomalies(id, results[id])
  // Numéros du corrigé, hors en-tête.
  const line = (n: number) => rows[n - 1]
  expect(line(7)).toMatchObject({ reference: 'T425', montant_eur: 42 })
  expect(line(30)).toEqual(line(7))
  expect(line(15)).toMatchObject({ reference: 'T455', service: null })
  expect(line(27)).toMatchObject({ reference: 'T489', montant_eur: 245 })
  expect(await inspect(references.id)).toEqual([line(7), line(30)])
  expect(await inspect(services.id)).toEqual([line(15)])
  expect(await inspect(amounts.id)).toEqual([line(27)])
  const html = renderToStaticMarkup(createElement(Report, { doc, results, close() {} }))
  expect(html).toContain('Suspendre le remboursement.')
  expect(html).toContain('<figure')
  expect(html).toMatch(/<strong[^>]*>1\s849<\/strong>/)
}, 20000)
