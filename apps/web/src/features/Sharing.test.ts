import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  openNotebook,
  parseNotebook,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
} from '@trame/domain'
import { blank, makeCell, examples } from '@/lib/templates'
import { Session } from '@/lib/session'
import { ApplicationForm } from './ApplicationForm'
import { Report } from './Report'

describe('Transmettre une analyse', () => {
  it('redemande le TSV lié à l’ouverture sans inclure le fichier ni son aperçu', async () => {
    const data = { ...makeCell('data', 'ventes', ''), delimited: 'tsv' as const }
    const session = new Session(blank('Carnet', [data]), false, {
      run: async () => ({ value: [{ ville: 'SECRÈTE' }], stdout: '' }),
      dispose: () => {},
    })
    const render = (session: Session) =>
      renderToStaticMarkup(
        createElement(ApplicationForm, {
          session,
          state: session.snapshot(),
          untrusted: true,
          upload: () => {},
        }),
      )
    await session.attachFile(data, new File(['ville\nSECRÈTE'], 'privé.tsv'), 0)
    expect(render(session)).toContain('TSV lié')
    const text = serializeApplication(session.snapshot().doc, true)
    expect(text).not.toMatch(/SECRÈTE|privé/)
    const copy = new Session(openNotebook(text).notebook)
    expect(render(copy)).toContain('TSV attendu')
  })

  it('ouvre le fichier de démonstration avec les données fictives de livraison', () => {
    const json = readFileSync(
      new URL('../../../../exemples/livraisons.app.trame.json', import.meta.url),
      'utf8',
    )
    const { application, notebook } = openNotebook(json)
    expect(application).toBe(true)
    const source = (c: (typeof notebook.cells)[number]) =>
      c.type === 'data' ? JSON.parse(c.source) : c.source
    const demo = examples().find((b) => b.title === notebook.title)!
    expect(notebook.cells.map(source)).toEqual(demo.cells.map(source))
  })
  it('ouvre en mode Application avec les champs mais sans les données par défaut', () => {
    const doc = examples().find((b) => b.title === 'Suivi des livraisons')!
    const snapshot = serializeNotebook(doc)
    const source = serializeApplication(doc)
    const { application, notebook } = openNotebook(source)
    expect(application).toBe(true)
    expect(parseNotebook(source)).toEqual(parseNotebook(serializeTemplate(doc)))
    expect(source).not.toContain('Atelier Orme')
    expect(notebook.cells.filter((c) => c.type === 'data').map((c) => c.source)).toEqual(['', ''])
    expect(serializeNotebook(doc)).toEqual(snapshot)
    const session = new Session(notebook)
    expect(session.snapshot().results).toEqual({})
    const form = renderToStaticMarkup(
      createElement(ApplicationForm, {
        session,
        state: session.snapshot(),
        untrusted: true,
        upload: () => {},
      }),
    )
    expect(form).toContain('Retard maximal accepté')
    expect(form).toContain('2 fichiers à fournir')
    expect(form).toContain('Charger commandes')
    expect(form).not.toContain('SELECT')
  })
  it('inclut les données sur demande et ne confère aucun droit au fichier', () => {
    const doc = examples()[1]
    const exported = serializeApplication(doc, true)
    const reopened = openNotebook(exported)
    expect(reopened.notebook).toEqual(doc)
    expect(openNotebook(serializeNotebook(doc)).application).toBe(false)
    expect(
      openNotebook(
        JSON.stringify({
          ...doc,
          openIn: 'application',
          trusted: true,
          results: [{ name: 'confidentiel' }],
        }),
      ),
    ).toEqual(reopened)
    expect(openNotebook(JSON.stringify({ ...doc, openIn: true })).application).toBe(false)
    expect(() =>
      openNotebook(
        JSON.stringify({ ...doc, openIn: 'application', cells: [doc.cells[1], doc.cells[1]] }),
      ),
    ).toThrow()
  })
  it('exclut sources, tableaux bruts, diagnostics, sorties périmées, erreurs et journaux du rapport', () => {
    const data = makeCell('data', 'origine', '[{"brut":"DONNEE_PRIVEE"}]')
    const total = makeCell('sql', 'bilan', 'SELECT SECRET', [data.id])
    const old = makeCell('javascript', 'ancien', 'ANCIEN_CODE')
    const failed = makeCell('python', 'erreur', 'ERREUR_CODE')
    const doc = blank('Compte rendu', [
      data,
      total,
      old,
      failed,
      makeCell('markdown', 'note', 'Montant **{{bilan}}**'),
    ])
    const results = {
      [data.id]: { ms: 0, value: JSON.parse(data.source), stdout: '' },
      [total.id]: { ms: 1, value: 42, stdout: 'SORTIE_PRIVEE' },
      [old.id]: { ms: 0, value: 'OBSOLÈTE', stale: true, stdout: '' },
      [failed.id]: { ms: 0, value: null, error: 'MESSAGE_PRIVE', stdout: '' },
    }
    const html = renderToStaticMarkup(createElement(Report, { doc, results, close: () => {} }))
    expect(html).toContain('Montant <strong>42</strong>')
    expect(html).toContain('exclus du rapport')
    expect(html).not.toMatch(/SECRET|PRIV|OBSOLÈTE|_CODE/)
  })
  it('distingue un extrait de tableau du résultat complet', () => {
    const table = makeCell('python', 'tableau', '')
    const rows = Array.from({ length: 51 }, (_, i) =>
      Object.fromEntries(Array.from({ length: 9 }, (_, j) => ['col' + j, 'r' + i + 'c' + j])),
    )
    const html = renderToStaticMarkup(
      createElement(Report, {
        doc: blank('Essai', [table]),
        results: { [table.id]: { value: rows, stdout: '', ms: 0 } },
        close: () => {},
      }),
    )
    expect(html).toContain('50 lignes sur 51')
    expect(html).toContain('8 colonnes sur 9')
    expect(html).toContain('r49c7')
    expect(html).not.toMatch(/r50c0|r49c8/)
  })
})
