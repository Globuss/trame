import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { defaultQuality, type Cell, type QualityRule } from '@trame/domain'
import { Session, type Output } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { ApplicationForm } from '../ApplicationForm'
import { Report } from '../Report'
import { QualityEditor } from './QualityEditor'
import { QualityResult } from './QualityResult'
import { qualityColumns, qualitySources } from './rules'

const table = makeCell('data', 'ventes', '[{"montant":42,"client":"PRIVÉ"}]')
function check(name: string, patch: Partial<QualityRule> = {}, source: Cell = table) {
  const rule = { ...defaultQuality, column: 'montant', ...patch }
  return makeCell('quality', name, JSON.stringify(rule), [source.id])
}
const good = { total: 7, anomalies: 0, measure: 7, status: 'ok' }
const output = (row: object = good): Output => ({ value: [row], stdout: '', ms: 1 })

function editor(cell: Cell, source: Cell = table, results: Record<string, Output> = {}) {
  return renderToStaticMarkup(
    createElement(QualityEditor, { cell, cells: [source, cell], results, onUpdate() {} }),
  )
}
function verdict(cell: Cell, result: Output) {
  return renderToStaticMarkup(
    createElement(QualityResult, {
      cell,
      output: result,
      sourceName: table.name,
      loadAnomalies: async () => [],
      onInspect() {},
    }),
  )
}

describe('Réglages du contrôle qualité', () => {
  it('propose tables versionnées, vues et résultats de code sans créer un cycle', () => {
    const lake = { ...table, lakeId: 'a'.repeat(64), source: '', delimited: 'csv' as const }
    const view = { ...makeCell('sql', 'vue', '', [lake.id]), view: true as const }
    const code = makeCell('python', 'calcul', '')
    const control = check('verifier', {}, lake)
    const downstream = makeCell('sql', 'bilan', '', [control.id])
    const cells = [lake, view, code, control, downstream, makeCell('parameter', 'filtre', '')]
    expect(qualitySources(cells, control.id)).toEqual([lake, view, code])
    expect(qualityColumns(output({ reference: 'CLIENT' }))).toEqual([
      { name: 'reference', kind: 'Texte' },
    ])
    expect(qualityColumns({ ...output({ cache: 1 }), stale: true })).toEqual([])
  })

  it('propose les champs du schéma sans consulter les lignes de la vue', () => {
    const columns = qualityColumns({
      get value(): unknown {
        throw new Error('Lecture des valeurs')
      },
      stdout: '',
      ms: 2,
      view: true,
      schema: {
        format: 'duckdb',
        columns: [
          { name: 'montant', type: 'DECIMAL(14,2)' },
          { name: 'date', type: 'DATE' },
        ],
      },
    })
    expect(columns).toEqual([
      { name: 'montant', kind: 'Décimal' },
      { name: 'date', kind: 'Date' },
    ])
  })

  it('utilise les colonnes disponibles ou permet la saisie manuelle avant calcul', () => {
    const known = editor(check('renseigne'), table, { [table.id]: output({ montant: 'PRIVÉ' }) })
    expect(known).toContain('Valeurs obligatoires')
    expect(known).toContain('Montant')
    expect(known).not.toContain('PRIVÉ')
    const query = makeCell('sql', 'derniere', '')
    const html = editor(check('bilan', { column: '' }, query), query)
    expect(html).toContain('Nom exact')
    expect(html).toContain('Exécutez la source')
  })

  it('distingue valeur vide et valeur manquante dans une liste', () => {
    const html = editor(check('liste', { kind: 'allowed', values: ['A', 'B', ''] }))
    expect(html).toContain('A\nB')
    expect(html).toContain('Autoriser le texte vide')
    expect(html).toContain('checked=""')
  })
})

describe('Restitution des contrôles', () => {
  it('propose de consulter uniquement les anomalies mesurées et courantes', () => {
    const control = check('unicite', { kind: 'unique' })
    const bad = output({ total: 7, anomalies: 2, measure: 5, status: 'warning' })
    const html = verdict(control, bad)
    expect(html).toContain('Alerte')
    expect(html).toContain('2 répétitions sur 7 lignes')
    expect(html).toContain('5 valeurs distinctes')
    expect(html).toContain('Voir les anomalies (20 max.)')
    expect(html).toContain('Ouvrir en SQL')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toMatch(/<table|SELECT |hash\(/)
    expect(verdict(control, output())).not.toContain('Voir les anomalies')
    expect(verdict(control, { ...bad, stale: true })).not.toMatch(
      /Voir les anomalies|Ouvrir en SQL|Alerte|répétitions/,
    )
    expect(verdict(control, { ...bad, error: 'Échec' })).not.toMatch(
      /Voir les anomalies|Ouvrir en SQL|Alerte|répétitions/,
    )
    expect(verdict(control, output({ ...good, total: 0, measure: null }))).toContain('Sans données')
  })

  it('situe le total dans chaque version sans suggérer des anomalies ligne par ligne', () => {
    const control = check('evolution', { kind: 'variation', threshold: 10 })
    const row = {
      total: 1,
      anomalies: 1,
      measure: 25,
      status: 'warning',
      previousVersion: 2,
      version: 5,
      previous: 100,
      current: 125,
    }
    const html = verdict(control, output(row))
    expect(html).toContain('De 100 en v2 à 125 en v5. +25 %')
    expect(html).toContain('10 % maximum')
    expect(html).not.toMatch(/Voir les anomalies|Ouvrir en SQL|sur 1 ligne/)
    expect(verdict(control, output({ ...row, previous: 0, measure: null }))).toContain(
      'Pourcentage indéfini',
    )
  })

  it('donne le même bilan dans l’application et le PDF sans exposer de détails périmés', () => {
    const cells = ['valide', 'attention', 'erreur', 'perime', 'absent', 'echec', 'off', 'bloque'].map(
      (name) => check(name, { severity: name === 'erreur' ? 'error' : 'warning' }),
    )
    const [valid, warning, error, stale, , failed, disabled, blocked] = cells
    disabled.disabled = true
    const hidden = { ...makeCell('data', 'autre', '[]'), disabled: true as const }
    blocked.dependsOn = [hidden.id]
    const doc = blank('Carnet', [table, hidden, ...cells])
    const session = new Session(doc)
    const results = {
      [valid.id]: output(),
      [warning.id]: output({ total: 7, anomalies: 1, measure: 6, status: 'warning' }),
      [error.id]: output({ total: 7, anomalies: 2, measure: 5, status: 'error' }),
      [stale.id]: { ...output(), stale: true },
      [failed.id]: { ...output(), error: 'Erreur privée' },
      [disabled.id]: output(),
      [blocked.id]: output(),
    }
    const app = renderToStaticMarkup(
      createElement(ApplicationForm, {
        session,
        state: { ...session.snapshot(), results },
        untrusted: false,
        upload() {},
      }),
    )
    const report = renderToStaticMarkup(createElement(Report, { doc, results, close() {} }))
    for (const html of [app, report]) {
      expect(html).toContain('1 conforme')
      expect(html).toContain('1 alerte')
      expect(html).toContain('1 erreur')
      expect(html).toContain('2 à actualiser')
      expect(html).toContain('1 calcul en échec')
      expect(html).not.toMatch(/Voir les anomalies|Ouvrir en SQL|PRIVÉ|Erreur privée/)
    }
    expect(report).toContain('2 anomalies sur 7 lignes')
    expect(report).toContain('Montant dans Ventes')
  })
})
