import { describe, expect, it, vi } from 'vitest'
import { serializeApplication, serializeNotebook } from '@trame/domain'
import { blank, makeCell } from '@/lib/templates'
import { acceptedFiles, readImport } from './fileImport'
import { SessionOrigin } from './sessionOrigin'

describe('Ouverture de carnets dans un nouvel espace de travail', () => {
  const code = makeCell('python', 'calcul', 'raise Exception("pas de calcul à l’ouverture")')
  const doc = blank('Simulation', [code])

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
    [{}, /n’est pas un carnet Trame.*\.trame\.json/],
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
    expect(acceptedFiles(table)).toBe('.csv,.xlsx')
    const file = new File([serializeNotebook(doc)], 'exemple.json')
    await expect(readImport(file, doc, target)).rejects.toThrow(/CSV ou XLSX/)
    const csv = new File(['produit;nombre\nbois;42'], 'tableau.csv')
    await expect(readImport(csv, doc, target)).resolves.toMatchObject({
      kind: 'tables',
      tables: [{ rows: [{ produit: 'bois', nombre: 42 }] }],
      skipped: [],
    })
  })

  it('réutilise uniquement la note initiale vide pour un fichier Parquet sans conserver son nom', async () => {
    const file = new File([], 'nom-prive.parquet')
    const note = makeCell('markdown', 'note', '')
    const result = await readImport(file, blank('Exemple', [note]), { index: 5 })
    expect(result).toMatchObject({ kind: 'parquet', cell: { id: note.id, parquet: true }, index: 1 })
    expect(JSON.stringify(result)).not.toContain(file.name)
    const table = makeCell('data', 'ventes', '[]')
    const doc = blank('Exemple', [table])
    expect(acceptedFiles({ ...table, parquet: true })).toBe('.parquet')
    await expect(readImport(file, doc, { index: 0, replace: table.id })).rejects.toThrow(/liaisons/)
  })
})
