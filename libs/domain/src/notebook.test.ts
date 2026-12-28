import { describe, expect, it } from 'vitest'
import {
  affectedCells,
  applyCommand,
  coverColors,
  openNotebook,
  parseNotebook,
  planExecution,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  type Cell,
  type CellType,
  type CoverColor,
  type Notebook,
} from './index'

function cell(name: string, type: CellType, ...dependsOn: string[]): Cell {
  return { id: 'id-' + name, name, type, dependsOn, source: '' }
}

function example(): Notebook {
  return {
    schemaVersion: 1,
    id: 'ec635b18-45bc-4e00-b4d5-64b19e650e1d',
    title: 'Expéditions',
    updatedAt: '2026-01-01T00:00:00.000Z',
    cells: [
      cell('consignes', 'markdown'),
      cell('rapport', 'typescript', 'id-retards', 'id-colis'),
      cell('retards', 'sql', 'id-suivi'),
      cell('colis', 'python', 'id-suivi'),
      cell('suivi', 'data'),
      cell('stock', 'javascript'),
      cell('inventaire', 'typescript', 'id-stock'),
    ],
  }
}

describe('Exécuter le carnet des expéditions', () => {
  it('calcule les entrées du rapport une seule fois, même si le rapport les précède', () => {
    expect(planExecution(example(), 'id-rapport')).toEqual([
      'id-suivi',
      'id-retards',
      'id-colis',
      'id-rapport',
    ])
  })

  it('inclut les calculs indépendants dans une relance complète et ignore les notes', () => {
    expect(planExecution(example())).toEqual([
      'id-suivi',
      'id-retards',
      'id-colis',
      'id-rapport',
      'id-stock',
      'id-inventaire',
    ])
    expect(planExecution(example(), 'id-consignes')).toEqual([])
    expect(() => planExecution(example(), 'absent')).toThrow(/introuvable/)
  })

  it('périme le suivi et ses résultats sans toucher au stock', () => {
    expect(affectedCells(example(), 'id-suivi')).toEqual([
      'id-suivi',
      'id-retards',
      'id-colis',
      'id-rapport',
    ])
  })
})

describe('Maîtriser les calculs déclenchés par une cellule', () => {
  it('refuse dès la lecture et la saisie les liaisons Python que le moteur rejetterait', () => {
    const doc = example()
    const caller = doc.cells[1]
    const fn = { cellId: 'id-colis', name: 'calculTTC', alias: 'prixTTC' }
    for (const word of ['globalThis', 'parseInt', 'isNaN', 'encodeURIComponent', 'escape']) {
      for (const binding of [
        { ...fn, name: word },
        { ...fn, alias: word },
      ]) {
        const patch = { bindings: [binding] }
        expect(() => applyCommand(doc, { type: 'update', id: caller.id, patch })).toThrow(
          /Fonction liée/,
        )
        const cells = doc.cells.map((c) => (c === caller ? { ...c, ...patch } : c))
        expect(() => parseNotebook(JSON.stringify({ ...doc, cells }))).toThrow(/Fonction liée/)
      }
    }
  })

  it('distingue les noms de cellule, les fonctions Python et les membres Rust qualifiés', () => {
    const data = cell('parseint', 'data')
    const python = cell('tarifs', 'python')
    const rust = cell('outils', 'rust')
    const caller = cell('bilan', 'typescript', data.id, python.id, rust.id)
    caller.bindings = [
      { cellId: python.id, name: 'calculTTC', alias: 'montantTTC' },
      { cellId: rust.id, name: 'parseInt', alias: 'outils.parseInt' },
    ]
    const doc = { ...example(), cells: [data, python, rust, caller] }
    expect(parseNotebook(serializeNotebook(doc))).toEqual(doc)
    const [fn, member] = caller.bindings
    for (const bindings of [
      [member, { ...fn, alias: 'outils' }],
      [{ ...fn, alias: 'outils' }, member],
    ]) {
      expect(() => applyCommand(doc, { type: 'update', id: caller.id, patch: { bindings } })).toThrow(
        /fonction Python.*module Rust/,
      )
    }
    for (const name of ['parseInt', 'globalThis', 'globalthis']) {
      expect(() => applyCommand(doc, { type: 'update', id: data.id, patch: { name } })).toThrow(
        /Nom de cellule/,
      )
    }
  })

  it('préserve les dépendances Python, Rust et TypeScript à la réouverture', () => {
    const source = cell('mesures', 'python')
    const sum = cell('cumul', 'rust', source.id)
    sum.source = 'inputs["mesures"].as_array().unwrap().len()'
    const report = cell('bilan', 'typescript', sum.id)
    const doc = { ...example(), cells: [report, sum, source] }
    const reopened = parseNotebook(serializeNotebook(doc))
    expect(reopened.cells).toEqual(doc.cells)
    expect(planExecution(reopened, report.id)).toEqual([source.id, sum.id, report.id])
    expect(affectedCells(reopened, sum.id)).toEqual([sum.id, report.id])

    sum.bindings = [{ cellId: source.id, name: 'total', alias: 'total' }]
    expect(() => serializeNotebook(doc)).toThrow(/fonctions liées/)
  })

  it.each([
    ['data', ['id-stock'], /cellule de données/],
    ['markdown', ['id-stock'], /note Markdown/],
    ['chart', ['id-suivi', 'id-stock'], /seule source/],
  ] as const)(
    'refuse les dépendances interdites de type %s à l’import, à la modification et à l’exécution',
    (type, inputs, reason) => {
      const doc = example()
      const target = cell('cible', type)
      doc.cells.push(target)
      expect(() =>
        applyCommand(doc, {
          type: 'update',
          id: target.id,
          patch: { dependsOn: [...inputs] },
        }),
      ).toThrow(reason)
      expect(target.dependsOn).toEqual([])
      target.dependsOn = [...inputs]
      expect(() => parseNotebook(JSON.stringify(doc))).toThrow(reason)
      expect(() => planExecution(doc, target.id)).toThrow(reason)
    },
  )

  it('remplace les données sans planifier les calculs du fichier importé', () => {
    const imported = parseNotebook(JSON.stringify(example()))
    const { notebook } = applyCommand(imported, {
      type: 'update',
      id: 'id-suivi',
      patch: { source: '[{"id":42}]' },
    })
    expect(planExecution(notebook, 'id-suivi')).toEqual(['id-suivi'])
  })

  it('accepte un graphique vide puis le relie à une seule source', () => {
    const added = applyCommand(example(), { type: 'insert', cell: cell('courbe', 'chart'), index: 0 })
    const linked = applyCommand(added.notebook, {
      type: 'update',
      id: 'id-courbe',
      patch: { dependsOn: ['id-suivi'] },
    })
    expect(planExecution(linked.notebook, 'id-courbe')).toEqual(['id-suivi', 'id-courbe'])
  })
})

describe('Modifier une procédure', () => {
  it('conserve la couleur choisie dans les fichiers sans modifier les carnets précédents', () => {
    const original = example()
    expect(parseNotebook(serializeNotebook(original))).not.toHaveProperty('cover')
    for (const cover of coverColors) {
      const { notebook, event } = applyCommand(original, { type: 'cover', cover })
      expect(original).not.toHaveProperty('cover')
      expect(event).toEqual({
        type: 'cover',
        notebookId: original.id,
        at: notebook.updatedAt,
        invalidated: [],
      })
      for (const save of [serializeNotebook, serializeTemplate, serializeApplication]) {
        expect(openNotebook(save(notebook)).notebook).toMatchObject({ schemaVersion: 1, cover })
      }
    }
  })

  it('limite les couvertures à la palette lors de la lecture et des modifications', () => {
    const doc = example()
    for (const cover of ['#00aaff', 'constructor', null, ['blue'], 1]) {
      expect(() => parseNotebook(JSON.stringify({ ...doc, cover }))).toThrow(/couverture/)
      expect(() => applyCommand(doc, { type: 'cover', cover: cover as CoverColor })).toThrow(
        /couverture/,
      )
    }
  })

  it('conserve le document initial et produit un événement sans contenu métier', () => {
    const doc = example()
    const { notebook, event } = applyCommand(doc, {
      type: 'update',
      id: 'id-retards',
      patch: { name: 'en_retard', source: 'SELECT 48' },
    })
    expect(doc).toEqual(example())
    expect(notebook.cells[2].source).toBe('SELECT 48')
    expect(notebook.cells[1].dependsOn).toContain('id-retards')
    expect(event).toEqual({
      type: 'update',
      notebookId: doc.id,
      cellId: 'id-retards',
      invalidated: ['id-retards', 'id-rapport'],
      at: notebook.updatedAt,
    })
  })

  it('refuse une dépendance circulaire sans altérer la procédure', () => {
    const doc = example()
    expect(() =>
      applyCommand(doc, {
        type: 'update',
        id: 'id-retards',
        patch: { dependsOn: ['id-rapport'] },
      }),
    ).toThrow(/Cycle/)
    expect(doc).toEqual(example())
  })

  it('retire les références de la source supprimée et signale les résultats périmés', () => {
    const doc = example()
    const { notebook, event } = applyCommand(doc, { type: 'remove', id: 'id-suivi' })
    expect(event.invalidated).toEqual(affectedCells(doc, 'id-suivi'))
    expect(notebook.cells.flatMap((item) => item.dependsOn)).not.toContain('id-suivi')
    expect(planExecution(notebook, 'id-rapport')).toEqual(['id-retards', 'id-colis', 'id-rapport'])
    expect(doc).toEqual(example())
  })

  it('autorise un titre provisoire, un ajout et un déplacement sans modifier les calculs existants', () => {
    const renamed = applyCommand(example(), { type: 'rename', title: '' })
    expect(renamed.notebook.title).toBe('')
    expect(renamed.event.invalidated).toEqual([])
    const item = cell('annexe', 'chart', 'id-rapport')
    const added = applyCommand(renamed.notebook, { type: 'insert', cell: item, index: 0 })
    item.dependsOn.length = 0
    expect(added.event.invalidated).toEqual(['id-annexe'])
    expect(added.notebook.cells[0].dependsOn).toEqual(['id-rapport'])
    const moved = applyCommand(added.notebook, { type: 'move', id: 'id-annexe', index: 7 })
    expect(moved.notebook.cells.at(-1)?.name).toBe('annexe')
    expect(moved.event.invalidated).toEqual([])
  })

  it('refuse une position impossible ou une suppression sans cible', () => {
    expect(() => applyCommand(example(), { type: 'move', id: 'id-colis', index: 7 })).toThrow()
    expect(() => applyCommand(example(), { type: 'remove', id: 'absent' })).toThrow()
  })
})

describe('Partager un modèle d’expéditions', () => {
  it('vide toutes les sources de données et exclut les résultats sans modifier le carnet original', () => {
    const doc = example()
    doc.cells[4].source = '[{"client":"Atelier A"}]'
    doc.cells.push({ ...cell('tarifs', 'data'), source: '[{"tarif":3867}]' })
    const before = serializeNotebook(doc)
    const enriched = {
      ...doc,
      apiKey: 'secret',
      cells: doc.cells.map((item) => ({ ...item, output: 'trace privée' })),
    }
    const template = serializeTemplate(enriched)
    expect(template).not.toMatch(/Atelier A|3867|secret|trace privée/)
    expect(serializeNotebook(enriched)).toEqual(before)
    const data = parseNotebook(template).cells.filter((item) => item.type === 'data')
    expect(data.map((item) => [item.name, item.source])).toEqual([
      ['suivi', ''],
      ['tarifs', ''],
    ])
  })

  it('réimporte les notes, les règles, les graphiques et leurs dépendances puis accepte de nouvelles données', () => {
    const doc = example()
    doc.cells[0].source = 'Relancer après 48 heures.'
    doc.cells[2].source = 'SELECT * FROM suivi WHERE retard > 48'
    doc.cells[3].source = 'len(suivi)'
    doc.cells.push({ ...cell('courbe', 'chart', 'id-retards'), source: '{"x":"jour","y":"retard"}' })
    const source = {
      ...doc,
      cells: doc.cells.map((item) =>
        item.type === 'data' ? { ...item, source: '[{"retard":53}]' } : item,
      ),
    }
    const model = parseNotebook(serializeTemplate(source))
    expect(model).toEqual(doc)
    expect(serializeTemplate(model)).toBe(serializeNotebook(doc))
    const { notebook } = applyCommand(model, {
      type: 'update',
      id: 'id-suivi',
      patch: { source: '[{"retard":72}]' },
    })
    expect(planExecution(notebook, 'id-courbe')).toEqual(['id-suivi', 'id-retards', 'id-courbe'])
    expect(notebook.cells[4].source).toBe('[{"retard":72}]')
  })
})

describe('Transmettre le carnet', () => {
  it('préserve les sources et écarte les données de session dans les deux sens', () => {
    const doc = example()
    doc.cells[1].source = '{'
    const enriched = {
      ...doc,
      apiKey: 'secret',
      cells: doc.cells.map((item) => ({ ...item, output: [42] })),
    }
    expect(JSON.parse(serializeNotebook(enriched))).toEqual(doc)
    expect(parseNotebook(JSON.stringify(enriched))).toEqual(doc)
  })

  it.each([
    ['un identifiant répété', { id: 'id-stock' }],
    ['un nom répété', { name: 'stock' }],
    ['un mot réservé', { name: 'return' }],
    ['un identifiant dangereux', { id: '__proto__' }],
    ['un nom dangereux', { name: 'constructor' }],
    ['un langage inconnu', { type: 'shell' }],
    ['une référence absente', { dependsOn: ['absent'] }],
    ['une référence dupliquée', { dependsOn: ['id-stock', 'id-stock'] }],
    ['une référence à une note', { dependsOn: ['id-consignes'] }],
    ['une boucle', { dependsOn: ['id-rapport'] }],
    ['un contenu trop long en UTF-8', { source: 'é'.repeat(1024 * 1024 + 1) }],
  ])('refuse un fichier qui contient %s', (_, patch) => {
    const doc = example()
    Object.assign(doc.cells[2], patch)
    expect(() => parseNotebook(JSON.stringify(doc))).toThrow()
  })

  it('rejette un fichier malformé, une version future et une date impossible', () => {
    expect(() => parseNotebook('{')).toThrow(/JSON/)
    expect(() => parseNotebook(JSON.stringify({ ...example(), schemaVersion: 2 }))).toThrow(
      /Version de carnet non prise en charge.*compatible avec la version 1/,
    )
    expect(() =>
      parseNotebook(
        JSON.stringify({
          ...example(),
          updatedAt: '2026-02-31T12:34:56Z',
        }),
      ),
    ).toThrow(/Date/)
  })
  it('oriente vers le bon format pour un fichier JSON sans version de carnet', () => {
    for (const json of ['{"autre":42}', '[]', 'null']) {
      expect(() => openNotebook(json)).toThrow(
        'Ce fichier JSON n’est pas un carnet Trame. Ouvrez un fichier .trame.json.',
      )
    }
  })
})

describe('Saisir une requête dans un carnet chargé', () => {
  function edit(doc: Notebook, source: string) {
    return applyCommand(doc, { type: 'update', id: 'id-retards', patch: { source } }).notebook
  }

  it('partage uniquement les cellules validées, y compris les liens de fonction', () => {
    const doc = example()
    doc.cells[1].bindings = [{ cellId: 'id-colis', name: 'tarif', alias: 'prix' }]
    const initial = edit(doc, 'SELECT')
    const after = edit(initial, 'SELECT *')
    const caller = after.cells[1]
    expect(initial.cells[2]).not.toBe(after.cells[2])
    expect(initial.cells[2].source).toBe('SELECT')
    expect(caller).toBe(initial.cells[1])
    expect(caller).not.toBe(doc.cells[1])
    expect(Object.isFrozen(caller)).toBe(true)
    expect(Object.isFrozen(caller.dependsOn)).toBe(true)
    expect(Object.isFrozen(caller.bindings)).toBe(true)
    expect(Object.isFrozen(caller.bindings![0])).toBe(true)
    expect(() =>
      applyCommand(after, {
        type: 'update',
        id: 'id-retards',
        patch: { dependsOn: ['id-rapport'] },
      }),
    ).toThrow(/Cycle/)
  })

  it('compte les virgules, les échappements et les octets UTF-8 jusqu’à la limite exacte', () => {
    const doc = example()
    const size = 8 * 1024 * 1024
    for (const index of [0, 3, 4, 5]) doc.cells[index].source = 'é'.repeat(1_000_000)
    const prefix = 'SELECT "é"\n'
    doc.cells[2].source = prefix
    const padding = size - new TextEncoder().encode(serializeNotebook(doc)).byteLength
    const full = edit(doc, prefix + 'x'.repeat(padding))
    expect(new TextEncoder().encode(serializeNotebook(full)).byteLength).toBe(size)
    expect(() => edit(full, full.cells[2].source + 'x')).toThrow(/8 Mio/)
  })
})
