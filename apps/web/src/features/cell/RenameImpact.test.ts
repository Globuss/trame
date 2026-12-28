import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { defaultParameter, type Cell } from '@trame/domain'
import { Session } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { RenameImpact } from './RenameImpact'
import { cellCommands } from './commands'

function setup(cell: Cell, ...others: Cell[]) {
  const run = vi.fn()
  const session = new Session(blank('Carnet', [cell, ...others]), false, { run, dispose: vi.fn() })
  const render = (name: string) =>
    renderToStaticMarkup(createElement(RenameImpact, { cell, session, name }))
  return { render, session, run }
}

describe('Prévenir des références à vérifier avant de renommer une sortie', () => {
  it('ne consulte pas le carnet pour un nom inchangé, invalide ou une note', () => {
    for (const type of ['markdown', 'data'] as const) {
      const { session, render } = setup(makeCell(type, 'ventes', ''))
      const snapshot = vi.spyOn(session, 'snapshot')
      for (const name of [' ventes ', 'Nouveau nom', '', 'class']) expect(render(name)).toBe('')
      if (type === 'markdown') expect(render('titre')).toBe('')
      expect(snapshot).not.toHaveBeenCalled()
    }
  })

  it('signale les lectures directes et les citations sans réécrire les versions SQL ni les notes', () => {
    const sales = makeCell('data', 'ventes', '[]')
    const query = makeCell('sql', 'total', 'SELECT * FROM "VENTES"@v1', [sales.id])
    const note = makeCell('markdown', 'bilan', '**{{ ventes[0].prix }}** et {{ventes.length}}')
    const { session, render, run } = setup(
      sales,
      query,
      makeCell('python', 'analyse', 'len(total)', [query.id]),
      makeCell('chart', 'courbe', '', [sales.id]),
      note,
      makeCell('markdown', 'exemple', '`{{ventes}}` [lien](https://exemple.fr/{{ventes}})'),
      makeCell('markdown', 'archive', '{{ventes_archive}}'),
      makeCell('rust', 'calcul', 'inputs["ventes"]', [sales.id]),
    )
    const html = render('commandes')
    expect(html).toContain('role="status"')
    expect(html).toContain('<code>total, bilan, calcul</code>')
    expect(html).not.toMatch(/analyse|courbe|exemple|archive|SELECT|prix/)
    cellCommands(sales, 0, session).saveSettings({ name: 'commandes' })
    const { doc } = session.snapshot()
    expect(doc.cells[0].name).toBe('commandes')
    expect(doc.cells).toContainEqual(query)
    expect(doc.cells).toContainEqual(note)
    expect(session.sqlHistory.detached(query)).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  it('retrouve un paramètre cité hors graphe et les consommateurs désactivés', () => {
    const rate = makeCell('parameter', 'taux', JSON.stringify(defaultParameter()))
    const summary = makeCell('typescript', 'ttc', '1 + taux', [rate.id])
    summary.disabled = true
    const { render } = setup(rate, makeCell('markdown', 'resume', '{{taux}}'), summary)
    expect(render('tva')).toContain('<code>resume, ttc</code>')
  })

  it.each(['python', 'rust'] as const)('conserve les alias de fonction %s sans alerte', (type) => {
    const source = makeCell(type, 'tarifs', '')
    const alias = type === 'rust' ? 'tarifs.prix' : 'prix'
    const caller = makeCell('javascript', 'total', `${alias}()`, [source.id])
    caller.bindings = [{ name: 'prix', alias, cellId: source.id }]
    const { render } = setup(source, caller)
    expect(render('montants')).toBe('')
  })
})
