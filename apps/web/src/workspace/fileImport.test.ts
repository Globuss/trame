import { describe, expect, it, vi } from 'vitest'
import { serializeApplication, serializeNotebook } from '@trame/domain'
import { blank, makeCell } from '@/lib/templates'
import { LocalReader } from '@/imports/reader'
import { Session } from '@/lib/session'
import {
  acceptedFiles,
  pastedFile,
  insertTables,
  insertNote,
  readImport as inspect,
  type UploadTarget,
} from './fileImport'
import { SessionOrigin } from './sessionOrigin'
import { startAnalysis } from './useFileImport'

const readImport = (file: File, doc: ReturnType<typeof blank>, target: UploadTarget) =>
  inspect(file, doc, target, new LocalReader())

describe('Ouverture de carnets dans un nouvel espace de travail', () => {
  const code = makeCell('python', 'calcul', 'raise Exception("pas de calcul à l’ouverture")')
  const doc = blank('Simulation', [code])

  it('conserve les liaisons locales sur une reprise sans les transmettre aux imports ni aux copies', () => {
    const origin = new SessionOrigin()
    const source = origin.create(doc, 'local')
    const saved = source.snapshot().doc
    const version = {
      id: crypto.randomUUID(),
      notebookId: source.localNotebookId,
      savedAt: new Date().toISOString(),
      title: saved.title,
      count: saved.cells.length,
      label: 'Avant correction',
    }
    const manual = origin.restore(saved, version)
    expect(manual.snapshot().localVersion).toBe(version.id)
    const draft = origin.restore(manual.snapshot().doc, {
      id: crypto.randomUUID(),
      notebookId: manual.localNotebookId,
      savedAt: version.savedAt,
      title: saved.title,
      count: saved.cells.length,
      revision: 1,
    })
    expect(draft.snapshot().localVersion).toBeUndefined()
    for (const copy of [manual, draft]) {
      const restored = copy.snapshot().doc
      expect(restored.id).not.toBe(saved.id)
      expect(restored.cells[0].id).toBe(code.id)
      expect(origin.requiresTrust(copy)).toBe(true)
      expect(copy.localNotebookId).toBe(source.localNotebookId)
      expect(serializeNotebook(restored)).not.toContain(source.localNotebookId)
      expect(serializeApplication(restored)).not.toContain(source.localNotebookId)
    }
    const forged = { ...saved, id: source.localNotebookId }
    for (const copy of [
      origin.create(forged, 'application'),
      origin.create(forged, 'file'),
      origin.create(forged, 'untrustedCopy'),
      origin.duplicate(manual),
    ])
      expect(copy.localNotebookId).not.toBe(source.localNotebookId)
  })

  it('isole la confiance et le mode Application entre deux ouvertures du même document', async () => {
    const raw = { ...JSON.parse(serializeApplication(doc)), trusted: true, outputs: { calcul: 1 } }
    const file = new File([JSON.stringify(raw)], 'exemple.app.trame.json')
    const result = await readImport(file, blank(), { index: 0 })
    if (result.kind !== 'notebook') throw new Error('Un carnet était attendu.')
    expect(result.application).toBe(true)
    expect(result.doc).toEqual(doc)
    const origin = new SessionOrigin()
    const app = origin.create(result.doc, 'application')
    const book = origin.create(result.doc, 'file')
    expect(app.snapshot().doc.id).not.toEqual(book.snapshot().doc.id)
    expect(app.snapshot().doc.id).not.toEqual(doc.id)
    expect(origin.isApplication(app)).toBe(true)
    expect(origin.isApplication(book)).toBe(false)
    expect(origin.requiresTrust(app)).toBe(true)
    expect(app.snapshot()).toMatchObject({ dirty: false, results: {} })
    origin.trust(app)
    expect(origin.requiresTrust(app)).toBe(false)
    expect(origin.requiresTrust(book)).toBe(true)
  })

  it('ne transmet aucune autorisation à une copie non fiable, à une reprise ou à une proposition', () => {
    const origin = new SessionOrigin()
    const book = origin.create(doc, 'file')
    const duplicate = origin.duplicate(book)
    const recovery = origin.create(doc, 'untrustedCopy')
    origin.trust(book)
    for (const copy of [duplicate, recovery]) {
      expect(origin.requiresTrust(copy)).toBe(true)
      expect(copy.snapshot()).toMatchObject({ dirty: true, results: {} })
      expect(copy.snapshot().localVersion).toBeUndefined()
    }
    expect(origin.requiresTrust(origin.duplicate(book))).toBe(false)
    expect(origin.requiresTrust(origin.create(doc, 'local'))).toBe(false)
  })

  it('distingue un fichier Trame du fichier Jupyter et écarte les résultats importés', async () => {
    const raw = {
      nbformat: 4,
      nbformat_minor: 5,
      metadata: {},
      cells: [{ cell_type: 'code', source: ['1 + 1'], outputs: [{ text: 'sortie privée' }] }],
    }
    const file = new File([JSON.stringify(raw)], 'essai.IPYNB')
    const notebook = await readImport(file, blank(), { index: 0 })
    expect(notebook).toMatchObject({ kind: 'notebook', application: false })
    expect(JSON.stringify(notebook)).not.toContain('sortie privée')
    const trame = new File([serializeNotebook(doc)], 'essai.trame.json')
    expect(await readImport(trame, blank(), { index: 0 })).toMatchObject({
      kind: 'notebook',
      application: false,
      doc,
      warnings: [],
    })
  })

  it.each([
    [{}, /aucune colonne/],
    [{ schemaVersion: 2 }, /Version de carnet non prise en charge.*compatible avec la version 1/],
  ])('indique comment ouvrir le bon format pour %j', async (data, diagnostic) => {
    const file = new File([JSON.stringify(data)], 'essai.json')
    await expect(readImport(file, doc, { index: 0 })).rejects.toThrow(diagnostic)
  })

  it.each([
    ['exemple.ipynb', 16],
    ['exemple.json', 8],
  ] as const)('contrôle la taille de %s avant toute lecture', async (name, limit) => {
    const file = new File([], name)
    Object.defineProperty(file, 'size', { value: limit * 1024 * 1024 + 1 })
    const read = vi.spyOn(file, 'text')
    await expect(readImport(file, blank(), { index: 0 })).rejects.toThrow(limit + ' Mio')
    expect(read).not.toHaveBeenCalled()
  })
})

describe('Choix de la destination des données', () => {
  it('refuse un carnet en remplacement d’une table et conserve un CSV comme données', async () => {
    const table = makeCell('data', 'ventes', '[]')
    const doc = blank('Exemple', [table])
    const target = { index: 0, replace: table.id }
    expect(acceptedFiles(table)).toBe(
      '.csv,.tsv,.xlsx,.json,.jsonl,.ndjson,.geojson,.sqlite,.sqlite3,.db,.parquet',
    )
    const file = new File([serializeNotebook(doc)], 'exemple.json')
    await expect(readImport(file, doc, target)).rejects.toThrow(/carnet Trame/)
    const csv = new File(['produit;nombre\nbois;42'], 'tableau.csv')
    await expect(readImport(csv, doc, target)).resolves.toMatchObject({
      kind: 'tables',
      tables: [
        { name: 'tableau.csv', source: JSON.stringify([{ produit: 'bois', nombre: 42 }]), count: 1 },
      ],
    })
  })

  it('réutilise la note initiale vide ou la table ciblée pour Parquet sans conserver son nom', async () => {
    const file = new File([], 'nom-prive.parquet')
    const note = makeCell('markdown', 'note', '')
    const result = await readImport(file, blank('Exemple', [note]), { index: 5 })
    expect(result).toMatchObject({ kind: 'linked', cell: { id: note.id, parquet: true }, index: 1 })
    expect(JSON.stringify(result)).not.toContain(file.name)
    const table = makeCell('data', 'ventes', '[]')
    const doc = blank('Exemple', [table])
    expect(acceptedFiles({ ...table, parquet: true })).toBe('.parquet')
    expect(await readImport(file, doc, { index: 0, replace: table.id })).toMatchObject({
      kind: 'linked',
      cell: { id: table.id, name: 'ventes', parquet: true, source: '' },
    })
  })
})

describe('Tables locales', () => {
  it.each([
    ['clients.json', '[{"id":42}]'],
    ['clients.jsonl', '{"id":42}\n'],
    ['clients.ndjson', '{"id":42}\n'],
    ['clients.tsv', 'id\n42'],
  ])('accepte %s pour remplacer les données sans ouvrir un carnet', async (name, content) => {
    const table = makeCell('data', 'clients', '[]')
    const result = await readImport(new File([content], name), blank('Clientèle', [table]), {
      index: 0,
      replace: table.id,
    })
    expect(result).toEqual({ kind: 'tables', tables: [{ name, count: 1, source: '[{"id":42}]' }] })
  })
  it('prévisualise cinq lignes et importe la sélection en une seule opération réversible', async () => {
    const reader = new LocalReader()
    const ventes = Array.from({ length: 8 }, (_, id) => ({ id }))
    const file = new File(
      [JSON.stringify({ ventes, stock: [{ id: 0 }], prix: [{ id: 1 }] })],
      'ventes.json',
    )
    expect(await reader.open(file, true)).toMatchObject({
      kind: 'collection',
      sheets: [{ name: 'ventes' }, { name: 'stock' }, { name: 'prix' }],
    })
    const sample = await reader.preview({ index: 0 })
    expect(sample.count).toBe(8)
    expect(sample.rows).toHaveLength(5)
    expect(sample.columns).toEqual(['id'])
    const tables = await reader.collect([{ index: 0 }, { index: 2 }])
    const doc = blank('Bilan', [makeCell('markdown', 'note', '')])
    const kernel = { run: vi.fn(), dispose: vi.fn() }
    const session = new Session(doc, false, kernel)
    session.dispatch(insertTables(doc, { index: 1 }, tables))
    const result = session.snapshot().doc.cells
    expect(result.map((c) => c.name)).toEqual(['ventes', 'prix'])
    expect(JSON.parse(result[0].source)).toEqual(ventes)
    session.undo()
    expect(session.snapshot().doc.cells).toEqual(doc.cells)
    session.undo(true)
    expect(session.snapshot().doc.cells).toEqual(result)
    expect(kernel.run).not.toHaveBeenCalled()
  })
  it('guide la conversion des anciens classeurs', async () => {
    await expect(readImport(new File([], 'ancien.xls'), blank(), { index: 0 })).rejects.toThrow(
      /xlsx ou CSV/,
    )
  })
})

describe('Premiers pas sur une table importée', () => {
  it.each(['chart', 'quality'] as const)(
    'relie %s à la première table sans exécuter de code',
    async (next) => {
      const note = makeCell('markdown', 'note', '')
      const doc = blank('Ventes', [note])
      const kernel = { run: vi.fn(), dispose: vi.fn() }
      const session = new Session(doc, false, kernel)
      const source = '[{"ville":"Lille","total":45},{"ville":"Nice","total":80}]'
      const tables = ['ventes', 'avoirs'].map((name) => ({ name, count: 2, source }))
      session.dispatch(insertTables(doc, { index: 1, next }, tables))
      for (const table of session.snapshot().doc.cells) await session.run(table.id)
      await startAnalysis(
        {
          session,
          insert: (cell, index) => session.dispatch({ type: 'insert', cell, index }),
        },
        next,
        note.id,
      )
      const {
        doc: { cells },
        results,
      } = session.snapshot()
      expect(cells.map((cell) => cell.type)).toEqual(['data', next, 'data'])
      expect(cells[1].dependsOn).toEqual([cells[0].id])
      if (next === 'chart') {
        expect(JSON.parse(cells[1].source)).toMatchObject({ x: 'ville', y: 'total' })
        expect(results[cells[1].id]?.value).toBeDefined()
      } else {
        expect(JSON.parse(cells[1].source)).toMatchObject({ kind: 'required', column: '' })
        expect(results[cells[1].id]).toBeUndefined()
      }
      expect(kernel.run).not.toHaveBeenCalled()
    },
  )

  it('conserve le tableau entier sans créer de graphique inexploitable au-delà de 1 000 lignes', async () => {
    const source = makeCell(
      'data',
      'ventes',
      JSON.stringify(Array.from({ length: 1001 }, (_, i) => ({ mois: 'mars', montant: i }))),
    )
    const session = new Session(blank('Ventes', [source]), true)
    const insert = vi.fn()
    await expect(startAnalysis({ session, insert }, 'chart', source.id)).rejects.toThrow('regroupez')
    expect(insert).not.toHaveBeenCalled()
    expect(session.snapshot().results[source.id].value).toHaveLength(1001)
  })
  it('préserve les contrôles sur le fichier complet et évite les graphiques sur un aperçu', async () => {
    const file = new File([], 'ventes.parquet')
    expect(acceptedFiles(undefined, 'chart')).not.toMatch(/parquet|ipynb|markdown/)
    expect(acceptedFiles(undefined, 'quality')).toContain('.parquet')
    await expect(readImport(file, blank(), { index: 0, next: 'chart' })).rejects.toThrow(/regroupez/)
    await expect(readImport(file, blank(), { index: 0, next: 'quality' })).resolves.toMatchObject({
      kind: 'linked',
      cell: { parquet: true },
    })
    await expect(
      readImport(new File([], 'note.md'), blank(), { index: 0, next: 'quality' }),
    ).rejects.toThrow(/table/)
  })
})

describe('Conversion de la note active', () => {
  it.each([
    ['[Code];Nb\nA;1', 'tableau.csv', 1],
    ['[{"id":1}]', 'tableau.json', 1],
    ['{"id":1}\n{"id":2}', 'tableau.jsonl', 2],
  ])('convertit %s et garde la note intacte si le texte a changé', async (text, name, count) => {
    const note = makeCell('markdown', 'note', text)
    const doc = blank('Bilan', [note])
    const target = { index: 0, replace: note.id, pastedSource: text }
    const file = pastedFile(text)
    expect(file.name).toBe(name)
    const result = await readImport(file, doc, target)
    if (result.kind !== 'tables') throw new Error('Données attendues.')
    expect(result.tables[0].count).toBe(count)
    const cmd = insertTables(doc, target, result.tables)
    const session = new Session(doc, false, { run: vi.fn(), dispose: vi.fn() })
    session.dispatch(cmd)
    expect(session.snapshot().doc.cells).toMatchObject([{ id: note.id, type: 'data' }])
    session.undo()
    expect(session.snapshot().doc.cells).toEqual([note])
    session.dispatch({ type: 'update', id: note.id, patch: { source: 'Correction' } })
    expect(() => session.dispatch(cmd)).toThrow(/note a changé/)
    expect(session.snapshot().doc.cells[0].source).toBe('Correction')
  })
})

describe('Documentation Markdown et données géographiques', () => {
  it('importe une note réversible sans lancer ses exemples et protège les modifications concurrentes', async () => {
    const note = makeCell('markdown', 'note', '')
    const doc = blank('Guide', [note])
    const target = { index: 0, replace: note.id }
    const source = '# Guide\n\n~~~python\nprint(42)\n~~~\n'
    expect(acceptedFiles(note)).toContain('.md,')
    const result = await readImport(new File(['\ufeff' + source], 'Guide.MD'), doc, target)
    if (result.kind !== 'markdown') throw new Error('Une note était attendue.')
    const kernel = { run: vi.fn(), dispose: vi.fn() }
    const session = new Session(doc, false, kernel)
    session.dispatch(insertNote(doc, target, result))
    expect(session.snapshot().doc.cells).toMatchObject([{ type: 'markdown', name: 'note', source }])
    expect(() => insertNote(session.snapshot().doc, target, result)).toThrow(/destination/)
    expect(kernel.run).not.toHaveBeenCalled()
    session.undo()
    expect(session.snapshot().doc.cells).toEqual([note])
  })
  it('refuse le Markdown à la place de données et les fichiers illisibles', async () => {
    const table = makeCell('data', 'ventes', '[]')
    const doc = blank('Bilan', [table])
    await expect(
      readImport(new File(['# Test'], 'test.md'), doc, { index: 0, replace: table.id }),
    ).rejects.toThrow(/remplacer/)
    for (const data of ['', '\0', new Uint8Array([255]), 'a'.repeat(2 * 1024 * 1024 + 1)]) {
      await expect(readImport(new File([data], 'test.markdown'), doc, { index: 1 })).rejects.toThrow(
        /Markdown/,
      )
    }
  })
  it.each(['geojson', 'json'])('reconnaît les entités dans un fichier .%s', async (ext) => {
    const feature = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [2, 48] },
      properties: { ville: 'Paris' },
    }
    const result = await readImport(
      new File([JSON.stringify({ type: 'FeatureCollection', features: [feature] })], 'sites.' + ext),
      blank(),
      { index: 0 },
    )
    if (result.kind !== 'tables') throw new Error('Table attendue.')
    const [cell] = insertTables(blank(), { index: 0 }, result.tables).cells
    expect(cell.name).toBe('sites')
    expect(JSON.parse(cell.source)).toMatchObject([{ ville: 'Paris', longitude: 2, latitude: 48 }])
  })
})
