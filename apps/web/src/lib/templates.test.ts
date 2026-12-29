import { describe, it, expect } from 'vitest'
import { businessExamples, examples, suggestChart } from './templates'
import { runSql } from '../../../../libs/kernels/src/sql'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { parseNotebook, serializeTemplate } from '@trame/domain'
import { Session } from './session'
import { readTables } from './tabular'

describe('Proposer les colonnes d’un graphique', () => {
  it('choisit une catégorie et une colonne numérique complète', () => {
    const config = suggestChart([
      { ca: 3, ville: 'Lille', prix: 2 },
      { ca: null, ville: 'Nice', prix: 3 },
    ])
    expect(config).toMatchObject({ title: 'Prix', x: 'ville', y: 'prix', compare: '' })
  })
  it('évite de produire une série à partir de texte, de valeurs absentes ou d’un axe isolé', () => {
    for (const rows of [null, [], [{ ville: 'Lille', nom: 'Jean' }], [{ mois: 1 }]]) {
      expect(suggestChart(rows).y).toBe('')
    }
  })
})

it('présente les trois cas métier et les mêmes contrôles que le carnet de démonstration', async () => {
  const books = examples()
  const business = books.slice(0, businessExamples.length)
  expect(business.map((book) => book.title)).toEqual([
    'Analyse des ventes',
    'Suivi des livraisons',
    'Contrôle des commandes',
  ])
  expect(books.slice(business.length).map((book) => book.title)).toContain('De Rust à TypeScript')
  const demo = parseNotebook(await readFile('exemples/controle-commandes.trame.json', 'utf8'))
  const contents = (book: typeof demo) =>
    book.cells.map(({ name, type, source, dependsOn }) => ({
      name,
      type,
      source: type === 'markdown' ? source : JSON.parse(source),
      inputs: dependsOn.map((id) => book.cells.find((cell) => cell.id === id)?.name),
    }))
  expect(contents(business[2])).toEqual(contents(demo))
})

it('présente le graphique et son tableau de ventes avant les calculs SQL et Python', () => {
  const { cells } = examples()[0]
  expect(cells.map((cell) => cell.type)).toEqual(['markdown', 'chart', 'data', 'sql', 'python'])
  const [, chart, table, query, summary] = cells
  expect(chart.dependsOn).toEqual([table.id])
  expect(query.dependsOn).toEqual([table.id])
  expect(summary.dependsOn).toEqual([query.id])
})

it('recalcule les relances après modification du seuil sans inclure les livraisons ni les litiges', async () => {
  const { cells } = examples()[1]
  const query = cells.find((c) => c.name === 'a_relancer')!
  const inputs = Object.fromEntries(
    cells.filter((c) => c.type === 'data').map((c) => [c.name, JSON.parse(c.source)]),
  )
  const [settings] = await readTables(
    new File([await readFile(resolve('exemples/parametres.csv'), 'utf8')], 'parametres.csv'),
  )
  inputs.seuil = [{ value: settings.rows[0].seuil_heures }]
  const sql = async () =>
    (await runSql(query.source, inputs, resolve('node_modules/sql.js/dist/sql-wasm.wasm'))).value
  expect(await sql()).toMatchObject([{ id: 1841 }, { id: 1842 }, { id: 1844 }])
  inputs.seuil[0].value = 72
  expect(await sql()).toMatchObject([{ id: 1841 }])
})

describe('Réutiliser un modèle avec les fichiers CSV fournis', () => {
  async function restore(index: number) {
    const doc = parseNotebook(serializeTemplate(examples()[index]))
    const session = new Session(doc, false, {
      dispose() {},
      async run(language, source, inputs) {
        if (language !== 'sql') throw new Error('Un seul moteur attendu')
        return runSql(source, inputs, resolve('node_modules/sql.js/dist/sql-wasm.wasm'))
      },
    })
    for (const c of doc.cells.filter((c) => c.type === 'data')) {
      expect(c.source).toBe('')
      const file = c.name + '.csv'
      const data = await readFile(resolve('exemples', file), 'utf8')
      const [table] = await readTables(new File([data], file))
      session.dispatch({ type: 'update', id: c.id, patch: { source: JSON.stringify(table.rows) } })
    }
    return async (name: string) => {
      const id = doc.cells.find((c) => c.name === name)!.id
      await session.run(id)
      return session.snapshot().results[id].value
    }
  }
  it('reconstruit le graphique et classe les mois après remplacement du tableau', async () => {
    const run = await restore(0)
    expect(await run('evolution')).toHaveLength(3)
    expect(await run('meilleurs_mois')).toMatchObject([
      { mois: 'Février', ca_2026: 45000 },
      { mois: 'Mars' },
      { mois: 'Janvier' },
    ])
  })
  it('repère les relances avec deux fichiers et le paramètre du modèle', async () => {
    const run = await restore(1)
    expect(await run('a_relancer')).toMatchObject([{ id: 1841 }, { id: 1842 }, { id: 1844 }])
    expect(await run('sans_suivi')).toMatchObject([{ id: 1843 }])
  })
})
