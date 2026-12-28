import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { openNotebook, parseParameter } from '@trame/domain'
import { runJavaScript } from '../../../../libs/kernels/src/javascript'
import { runSql } from '../../../../libs/kernels/src/sql'
import { Session } from './session'
import { readTables } from './tabular'

it('rejoue le suivi des livraisons du destinataire sur deux journées avec SQLite et QuickJS', async () => {
  const file = await readFile(resolve('exemples/livraisons.app.trame.json'), 'utf8')
  const { notebook, application } = openNotebook(file)
  expect(application).toBe(true)
  const session = new Session(notebook, false, {
    dispose() {},
    async run(language, source, inputs) {
      if (language === 'sql')
        return runSql(source, inputs, resolve('node_modules/sql.js/dist/sql-wasm.wasm'))
      if (language === 'javascript') return runJavaScript(source, inputs, language)
      throw new Error('Moteur inattendu ' + language)
    },
  })
  const cell = (name: string) => notebook.cells.find((c) => c.name === name)!
  const threshold = cell('seuil')
  async function check(ids: number[], missing: number) {
    await session.refresh()
    const { results } = session.snapshot()
    const value = (name: string) => results[cell(name).id].value
    expect(value('a_relancer')).toMatchObject(ids.map((id) => ({ id })))
    expect(value('sans_suivi')).toMatchObject([{ id: missing }])
    expect(value('brouillons')).toMatchObject(ids.map((commande) => ({ commande })))
  }
  function setThreshold(value: number) {
    const source = JSON.stringify({ ...parseParameter(threshold.source), value })
    session.dispatch({ type: 'update', id: threshold.id, patch: { source } })
  }

  await check([1841, 1842, 1844], 1843)
  setThreshold(72)
  await check([1841], 1843)
  for (const name of ['commandes', 'suivi']) {
    const filename = name + '.csv'
    const text = await readFile(resolve('exemples/jour-2', filename), 'utf8')
    const [table] = await readTables(new File([text], filename))
    session.dispatch({
      type: 'update',
      id: cell(name).id,
      patch: { source: JSON.stringify(table.rows) },
    })
  }
  await check([1903, 1908], 1906)
  setThreshold(48)
  await check([1903, 1908, 1902, 1905], 1906)
})
