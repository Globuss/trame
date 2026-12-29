import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { defaultParameter, linkedFormat, type Cell } from '@trame/domain'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Session, type Output } from '@/lib/session'
import { blank, makeCell } from '@/lib/templates'
import { CellView } from '../CellView'
import { Report } from '../Report'
import { CellSettings } from './CellSettings'
import { versionedInputs } from './SqlSources'
import { indexCells } from './useCellView'

it('indexe les références dans les deux sens en conservant l’ordre du carnet', () => {
  const source = makeCell('data', 'ventes', '[]')
  const a = makeCell('sql', 'total', 'SELECT * FROM ventes', [source.id])
  const b = makeCell('python', 'compte', 'len(ventes)', [source.id])
  const links = indexCells([a, source, b])
  expect(links.byId.get(source.id)).toBe(source)
  expect(links.consumers.get(source.id)).toEqual([a, b])
  expect(links.consumers.has(a.id)).toBe(false)
})

function render(cell: Cell, reading: boolean, output?: Output, autoFocus = false, application = false) {
  const session = new Session(blank('Carnet', [cell]), false, { run: vi.fn(), dispose: vi.fn() })
  const state = session.snapshot()
  const noop = () => {}
  const tree = createElement(
    TooltipProvider,
    null,
    createElement(CellView, {
      cell,
      index: 0,
      links: indexCells(state.doc.cells),
      doc: state.doc,
      results: output ? { [cell.id]: output } : {},
      execution: 'idle',
      isolated: false,
      session,
      reading,
      application,
      autoFocus,
      jump: noop,
      convert: noop,
      onNext: noop,
      upload: noop,
      run: noop,
      refreshLinked: noop,
      trace: noop,
      assist: noop,
      duplicate: noop,
      remove: noop,
      replace: noop,
      onChart: noop,
      onQuality: noop,
      inspectQuality: noop,
      onSql: noop,
      copyRows: noop,
      explore: noop,
      insertCall: noop,
    }),
  )
  if (!linkedFormat(cell) || !output) return renderToStaticMarkup(tree)
  vi.spyOn(session, 'hasFile').mockReturnValue(true)
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, tree))
}

it('montre le tableau sans outils techniques ni journal en Application', () => {
  const view = {
    ...makeCell('sql', 'analyse', 'SELECT * FROM ventes'),
    engine: 'duckdb' as const,
    view: true as const,
  }
  const output = { value: [{ ca_2026: 210 }], ms: 1, stdout: 'TRACE PRIVÉE' }
  const app = render(view, true, output, false, true)
  expect(app).toContain('CA 2026')
  expect(app).toContain('Aperçu du tableau')
  expect(app).toContain('210')
  expect(app).not.toMatch(/Affichage de|JSON|Interroger|Ajouter un contrôle|TRACE PRIVÉE|DuckDB|SELECT/)
  const edit = render(view, false, output)
  expect(edit).toContain('Ajouter un contrôle')
  expect(edit).toContain('JSON')
  expect(edit).toContain('Interroger en SQL')
})

it('garde le diagnostic technique dans le carnet', () => {
  const cell = makeCell('sql', 'total', 'SELECT 1')
  const output = {
    value: null,
    stdout: '',
    ms: 1,
    error: 'détail confidentiel',
    diagnostic: { title: 'Source indisponible', hint: 'Vérifiez le SQL en vue Édition.' },
  }
  const app = render(cell, true, output, false, true)
  expect(app).toContain('Source indisponible')
  expect(app).toContain('actualisez les résultats')
  expect(app).not.toMatch(/détail confidentiel|SQL|Édition/)
  expect(render(cell, false, output)).toContain('détail confidentiel')
})

it('propose les lignes sur demande en Application et réserve le SQL à l’édition', () => {
  const control = makeCell(
    'quality',
    'doublons',
    JSON.stringify({ kind: 'unique', column: 'reference', severity: 'warning' }),
  )
  const result = {
    value: [{ total: 10, anomalies: 1, measure: 9, status: 'warning' }],
    stdout: '',
    ms: 1,
    revision: 1,
  }
  const app = render(control, true, result, false, true)
  expect(app).toContain('Voir les anomalies')
  expect(app).not.toMatch(/Ouvrir en SQL|SELECT|<table/)
  expect(render(control, false, result)).toContain('Ouvrir en SQL')
  expect(render(control, true, { ...result, stale: true }, false, true)).not.toContain(
    'Voir les anomalies',
  )
})

it('propose le formatage en édition sur les cellules de code uniquement', () => {
  const sql = makeCell('sql', 'total', 'SELECT 1')
  const markup = render(sql, false)
  expect(markup).toContain('aria-label="Formater total"')
  expect(markup).toContain('aria-keyshortcuts="Alt+Shift+F"')
  expect(render(sql, true)).not.toContain('Formater total')
  expect(render(makeCell('markdown', 'note', ''), false)).not.toContain('Formater note')
  expect(render(makeCell('data', 'ventes', '[]'), false)).not.toContain('Formater ventes')
})

describe('Vues DuckDB', () => {
  const query: Cell = { ...makeCell('sql', 'mutations', 'SELECT 1'), engine: 'duckdb' }
  const view: Cell = { ...query, view: true }

  it('distingue l’aperçu automatique du résultat complet dans la cellule et le rapport', () => {
    const value = Array.from({ length: 50 }, (_, i) => ({ id: i, montant: i * 10 }))
    const output: Output = { value, view: true, ms: 14, stdout: '' }
    const html = render(query, false, output)
    expect(html).toContain('Aperçu automatique')
    expect(html).toContain('Les calculs SQL relisent toutes les lignes à la demande.')
    expect(html).toContain('Interroger en SQL')
    expect(html).toContain('Trier l’aperçu')
    expect(html).toContain('1 à 12 sur 50 dans l’aperçu')
    expect(html).not.toMatch(/Créer un graphique|Courbe|Barres/)
    expect(render(query, true, output)).toContain('Aperçu automatique')
    const report = renderToStaticMarkup(
      createElement(Report, {
        doc: blank('Analyse', [query]),
        results: { [query.id]: output },
        close: vi.fn(),
      }),
    )
    expect(report).toContain('Aperçu de la vue DuckDB (50 lignes, 2 colonnes)')
    expect(report).not.toContain('50 lignes sur 50')
  })

  it('ne propose pas de figer un aperçu automatique mais garde les versions déjà choisies', () => {
    const reader = makeCell('sql', 'total', 'SELECT count(*) FROM mutations', [query.id])
    const results = { [query.id]: { value: [{ a: 10 }], view: true as const, ms: 14, stdout: '' } }
    expect(versionedInputs(reader, [query], results).refs).toEqual([])
    expect(
      versionedInputs({ ...reader, source: reader.source + '@v1' }, [query], results).refs,
    ).toMatchObject([{ id: query.id, revision: 1 }])
  })

  it('propose la conversion dans le diagnostic en édition uniquement', () => {
    const failure: Output = {
      ms: 14,
      value: null,
      stdout: '',
      error: 'Résultat DuckDB trop volumineux',
      diagnostic: {
        title: 'Trop de données',
        hint: 'Conservez toutes les lignes.',
        viewSuggested: true,
      },
    }
    expect(render(query, false, failure)).toContain('Utiliser comme vue')
    expect(render(query, true, failure)).not.toContain('Utiliser comme vue')
    expect(render(view, false, failure)).not.toContain('Utiliser comme vue')
    expect(render(query, false, { ...failure, stale: true })).not.toContain('Utiliser comme vue')
  })

  it('explique comment lire la vue complète sans proposer un graphique sur son aperçu', () => {
    const output: Output = { value: [{ numero_voie: 34 }], view: true, ms: 12, stdout: '' }
    const html = render(view, false, output)
    expect(html).toContain('Vue SQL')
    expect(html).toContain('Aperçu de la vue.')
    expect(html).toContain('« Interroger en SQL » puis « Nombre de lignes »')
    expect(html).toContain('Interroger en SQL')
    expect(html).not.toContain('Créer un graphique')
    const reading = render(view, true, output)
    expect(reading).toContain('Aperçu de la vue.')
    expect(reading).not.toMatch(/Interroger en SQL|@mutations|SELECT 1/)
    const previous = render(query, false, { ...output, stale: true })
    expect(previous).toContain('Aperçu de la vue.')
    expect(previous).not.toContain('Interroger en SQL')
  })

  it('affiche le mode de sortie et impose DuckDB dans les réglages du lecteur', () => {
    const reader = makeCell('sql', 'total', 'SELECT count(*) FROM mutations', [view.id])
    const python = makeCell('python', 'bilan', '', [view.id])
    const session = new Session(blank('Carnet', [view, reader, python]), false, {
      run: vi.fn(),
      dispose: vi.fn(),
    })
    const settings = (cell: Cell) =>
      renderToStaticMarkup(
        createElement(CellSettings, { cell, session, save: vi.fn(), onClose: vi.fn() }),
      )
    expect(settings(view)).toMatch(/type="checkbox"[^>]*checked="".*Utiliser comme vue/)
    const form = settings(reader)
    expect(form).toMatch(/type="radio"[^>]*disabled=""[^>]*value="sqlite"/)
    expect(form).toContain('Vue DuckDB')
    const settingsPython = settings(python)
    expect(settingsPython).toContain('Vue DuckDB (Podman)')
    expect(settingsPython).toContain('mutations.count(&quot;*&quot;).fetchone()[0]')
  })
})

describe('Diagnostic de calcul', () => {
  const cell = makeCell('rust', 'simulation', '')
  const output = {
    ms: 12,
    value: null,
    stdout: '',
    error: 'trace confidentielle',
    diagnostic: { title: 'Compilation Rust impossible', hint: 'Ligne 7, colonne 3.' },
  }
  it('laisse le détail du moteur dans la cellule en édition', () => {
    const editing = render(cell, false, output)
    expect(editing).toContain('trace confidentielle')
    expect(editing).toContain('data-cell-error')
    expect(editing).toContain('Ligne 7, colonne 3.')
    expect(editing.match(/role="alert"/g)).toHaveLength(1)
  })
  it('ne transmet que le diagnostic public en lecture et masque les erreurs périmées', () => {
    const reading = render(cell, true, output)
    expect(reading).toContain('Compilation Rust impossible')
    expect(reading).not.toContain('trace confidentielle')
    expect(render(cell, false, { ...output, stale: true })).not.toContain('trace confidentielle')
  })
})

describe('Réglages dans la cellule', () => {
  it('propose les versions d’une table lue sans modifier la cible de DELETE', () => {
    const table = makeCell('data', 'ventes', '[]')
    const query = 'DELETE FROM ventes WHERE id IN (SELECT id FROM ventes@v4)'
    const writer = makeCell('sql', 'correction', query, [table.id])
    const { refs, target } = versionedInputs(writer, [table, writer])
    expect(target?.from).toBe(query.indexOf('ventes'))
    expect(refs).toMatchObject([{ id: table.id, from: query.lastIndexOf('ventes'), revision: 4 }])
  })

  it('ouvre le formulaire sous la barre du nouveau paramètre sans doubler la saisie', () => {
    const config = defaultParameter('number', 'Budget')
    const cell = makeCell('parameter', 'budget', JSON.stringify(config))
    const html = render(cell, false, undefined, true)
    const trigger = html.match(/<button[^>]+aria-label="Configurer budget"[^>]*>/)?.[0]
    const id = trigger?.match(/aria-controls="([^"]+)"/)?.[1]
    expect(trigger).toContain('aria-expanded="true"')
    expect(html).toContain('id="' + id + '"')
    expect(html).toMatch(
      /Options de budget.*<form data-inline-settings=.*autoFocus.*Annuler.*Appliquer/i,
    )
    expect(html.match(/aria-label="Budget"/g)).toHaveLength(1)
    expect(html).not.toContain('role="dialog"')
    expect(render(cell, false)).not.toContain('data-inline-settings')
    expect(render(cell, true, undefined, true)).not.toContain('data-inline-settings')
  })

  it('conserve les entrées liées et le moteur SQL dans un formulaire autonome', () => {
    const source = makeCell('data', 'ventes', '[]')
    const cell = makeCell('sql', 'total', 'SELECT * FROM ventes', [source.id])
    const session = new Session(blank('Carnet', [source, cell]), false, {
      run: vi.fn(),
      dispose: vi.fn(),
    })
    const html = renderToStaticMarkup(
      createElement(CellSettings, { cell, session, save: vi.fn(), onClose: vi.fn() }),
    )
    expect(html).toMatch(/<form data-inline-settings=.*Nom de sortie.*SQLite.*DuckDB.*Entrées liées/)
    expect(html).toMatch(/type="checkbox"[^>]*checked="".*ventes/)
    expect(html).toContain('type="submit"')
    expect(html).not.toContain('role="dialog"')
  })
})

describe('Afficher une cellule sans exposer de code en lecture', () => {
  it('présente le reçu SQL séparément des lignes du tableau et indique le total', () => {
    const table = makeCell('sql', 'cultures', '')
    const writer = makeCell('sql', 'correction', 'UPDATE cultures SET Nature = 42')
    const mutation = {
      operation: 'UPDATE' as const,
      tableId: table.id,
      tableName: table.name,
      previousRevision: 4,
      revision: 5,
      writerId: writer.id,
      writerName: writer.name,
      writerRevision: 1,
      rows: 28,
    }
    const receipt = { ms: 1, stdout: '', mutation, value: { previousRevision: 4 } }
    const html = render(writer, false, receipt)
    expect(html).toContain('du résultat n° 4 au n° 5')
    expect(html).toContain('28 lignes au total')
    expect(html).toContain('Voir les résultats de cultures')
    expect(html).not.toMatch(/previousRevision|Arbre|28 lignes modifiées/)
    const reading = render(writer, true, receipt)
    expect(reading).toContain('Mise à jour dans')
    expect(reading).not.toMatch(/Résultats de la table|UPDATE|previousRevision/)
    const output = { ...receipt, revision: 5, value: [{ Nature: 'LOL' }] }
    const data = render(table, false, output)
    expect(data).toContain('LOL')
    expect(data).not.toContain('Résultats de la table')
    expect(data).toMatch(/Table modifiée par .*correction/)
    expect(data.match(/Voir les résultats de cultures/g)).toHaveLength(1)
    const source = { ...table, type: 'data' as const, source: '[{"Nature":"L"}]' }
    const grid = render(source, false, output)
    expect(grid).toContain('LOL')
    expect(grid).toContain('pour cette session')
    expect(grid).toContain('Voir les résultats de cultures, résultat n° 5')
    expect(grid).toContain('rétablit ses données d’origine')
    expect(grid).toContain('« Tout exécuter » rejoue ensuite les écritures')
    expect(grid).not.toContain('Modifier Nature, valeur')
    expect(render(source, true, output)).not.toMatch(/correction|données d’origine|Voir les résultats/)
  })

  it('remplace une sortie obsolète par un avis sans afficher la source ni les résultats', () => {
    const cell = makeCell('python', 'rapport', 'contenu_prive()')
    const html = render(cell, true, {
      ms: 1,
      stdout: 'journal privé',
      value: 'ancienne valeur',
      stale: true,
    })
    expect(html).toContain('Résultat à actualiser')
    expect(html).not.toMatch(/contenu_prive|journal privé|ancienne valeur|Exécuter|Configurer/)
  })

  it('affiche la note en lecture sans les actions d’édition', () => {
    const cell = makeCell('markdown', 'introduction', 'Mon **résumé**')
    expect(render(cell, true)).toContain('<strong>résumé</strong>')
    expect(render(cell, true)).not.toContain('Modifier le Markdown')
    expect(render(cell, false)).toContain('Modifier le Markdown')
  })

  it('réserve le chargement du fichier Parquet à l’édition', () => {
    const cell = { ...makeCell('data', 'ventes', ''), parquet: true as const }
    expect(render(cell, true)).toContain('Aucun résultat')
    expect(render(cell, true)).not.toContain('Relier un fichier')
    expect(render(cell, false)).toContain('Relier un fichier Parquet pour ventes')
    expect(render(cell, false)).not.toContain('Modifier les données JSON')
  })

  it.each(['csv', 'tsv'] as const)('demande le bon format pour rétablir une liaison %s', (delimited) => {
    const cell = { ...makeCell('data', 'ventes', ''), delimited }
    expect(render(cell, true)).not.toContain('Relier un fichier')
    const html = render(cell, false)
    expect(html).toContain('Relier un fichier ' + delimited.toUpperCase() + ' pour ventes')
    expect(html).not.toMatch(/Parquet|Modifier les données JSON/)
    const linked = render(cell, false, { ms: 1, stdout: '', value: [{ id: 1 }] })
    expect(linked).toContain('Fichier lié.')
    expect(linked).toContain('Reliez-le à chaque réouverture')
  })

  it('réserve la configuration du graphique vide à l’édition', () => {
    const cell = makeCell('chart', 'ventes', '')
    expect(render(cell, true)).not.toContain('Configurer le graphique')
    expect(render(cell, false)).toContain('Configurer le graphique')
  })

  it('regroupe les commandes d’un tableau prêt sans changer les clés éditables', () => {
    const cell = makeCell('data', 'ventes', '[{"ca_2026":84}]')
    const result = { ms: 1, stdout: '', value: [{ ca_2026: 84 }] }
    const html = render(cell, false, result)
    expect(html.match(/aria-label="Options de ventes"/g)).toHaveLength(1)
    expect(html).toContain('aria-label="Configurer ventes"')
    expect(html).toContain('aria-label="Affichage de ventes"')
    expect(html).toContain('dans le carnet')
    expect(html).toContain('>CA 2026</span>')
    expect(html).toContain('title="ca_2026"')
    expect(html).toContain('aria-label="Modifier ca_2026, valeur 84"')
    expect(html).not.toContain('Exécuter ventes')
    expect(render(cell, true, result)).not.toMatch(
      /Options de ventes|Modifier ca_2026|Configurer ventes/,
    )
  })

  it('garde le titre et les contrôles du graphique, et propose une relance après modification', () => {
    const cell = makeCell(
      'chart',
      'evolution',
      JSON.stringify({
        title: 'Ventes mensuelles',
        x: 'mois',
        y: 'montant',
        compare: '',
        kind: 'line',
        unit: '€',
      }),
    )
    const result = { ms: 1, stdout: '', value: [{ mois: 'Mai', montant: 310 }] }
    const html = render(cell, false, result)
    expect(html).toContain('aria-label="Configurer evolution"')
    expect(html).toContain('>Ventes mensuelles</span>')
    expect(html).toContain('aria-label="Type de graphique"')
    expect(html).not.toContain('Exécuter evolution')
    expect(render(cell, false, { ...result, stale: true })).toContain('Exécuter evolution')
    expect(render(cell, true, result)).not.toMatch(/Configurer evolution|Type de graphique/)
  })
})

describe('Désactiver sans effacer', () => {
  it('garde la cellule et une action de reprise sans résultat ni bouton de calcul', () => {
    const cell = makeCell('python', 'produit', '2*21')
    cell.disabled = true
    const html = render(cell, false, { value: 'ancien résultat', stdout: '', ms: 10 })
    expect(html).toContain('Cellule désactivée')
    expect(html).toContain('aria-label="Réactiver produit"')
    expect(html).not.toContain('ancien résultat')
    expect(html).not.toContain('Exécuter produit')
    expect(render(cell, true)).toBe('')
  })
  it('masque aussi les notes explicitement désactivées en lecture', () => {
    const cell = makeCell('markdown', 'brouillon', 'Ne pas publier')
    cell.disabled = true
    expect(render(cell, true)).toBe('')
    expect(render(cell, false)).toContain('Réactiver brouillon')
  })
})

it('oriente vers le mode interactif et identifie une publication Python sans révéler son identifiant', () => {
  const cell = makeCell('python', 'prix', 'taux = 0.2\ndef ttc(prix): return prix * (1 + taux)')
  const output = { ms: 1, stdout: '', value: null }
  expect(render(cell, false, output)).toContain('activez le mode interactif')
  expect(render(cell, true, output)).not.toContain('activez le mode interactif')
  const html = render(cell, false, {
    ...output,
    publication: 'privé',
    functions: [{ name: 'ttc', signature: 'ttc(prix)', documentation: '' }],
  })
  expect(html).toContain('Session Python')
  expect(html).toContain('Utiliser en TypeScript')
  expect(html).not.toContain('privé')
})
