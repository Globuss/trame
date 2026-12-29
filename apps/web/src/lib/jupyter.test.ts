import { describe, expect, it } from 'vitest'
import { blank, makeCell } from './templates'
import { importJupyter, exportJupyter } from './jupyter'

describe('Jupyter nbformat 4', () => {
  it('conserve les contenus, noms, identifiants longs et liens de Trame sans exporter les sorties', () => {
    const data = makeCell('data', 'ventes', '[{"prix":5}]')
    data.id = 'a'.repeat(120)
    const threshold = makeCell('parameter', 'seuil', '{"kind":"number","value":2,"label":"Seuil"}')
    const sql = makeCell('sql', 'total', 'SELECT SUM(prix) AS prix FROM ventes', [data.id])
    const doc = blank('Exemple', [
      makeCell('markdown', 'note', '# Titre'),
      data,
      threshold,
      sql,
      makeCell('python', 'analyse', 'total[0]["prix"] > seuil', [sql.id, threshold.id]),
      makeCell('chart', 'graphe', '{}', [data.id]),
      makeCell('javascript', 'js', 'Math.random()'),
      makeCell('typescript', 'ts', 'const n: number = 1; n'),
      makeCell('rust', 'calcul', 'json!(inputs["ventes"])', [data.id]),
    ])
    doc.cover = 'iris'
    Object.assign(doc, { apiKey: 'secret-configuration', outputs: 'secret-sortie' })
    Object.assign(sql, { stdout: 'secret-console', metadata: { token: 'secret-metadata' } })
    const file = exportJupyter(doc)
    expect(file).not.toContain('secret-')
    const exported = JSON.parse(file)
    expect(exported).toMatchObject({
      nbformat: 4,
      nbformat_minor: 5,
      metadata: { kernelspec: { language: 'python' } },
    })
    expect(exported.cells[1].id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/)
    expect(exported.cells[3].cell_type).toBe('raw')
    expect(exported.cells[8].cell_type).toBe('raw')
    expect(exported.cells[4]).toMatchObject({ cell_type: 'code', outputs: [], execution_count: null })
    const imported = importJupyter(file, 'autre.ipynb')
    expect(imported.doc.cover).toBe('iris')
    expect(exportJupyter(imported.doc)).not.toContain('secret-')
    expect(imported.doc.cells.map((c) => c.id)).toEqual(doc.cells.map((c) => c.id))
    expect(imported.doc.cells.map((c) => c.source)).toEqual(doc.cells.map((c) => c.source))
    expect(imported.doc.cells[4].dependsOn).toEqual([sql.id, threshold.id])
    expect(imported.doc.cells[8]).toMatchObject({ type: 'rust', dependsOn: [data.id] })
    expect(imported.warnings).toEqual([])
  })

  it('rétablit une vue DuckDB figée et son contrôle sans embarquer l’accès à la table', () => {
    const table = makeCell('data', 'ventes', '')
    table.delimited = 'csv'
    table.lakeId = 'c'.repeat(64)
    const view = makeCell('sql', 'lignes', 'SELECT prix FROM ventes@v1', [table.id])
    view.engine = 'duckdb'
    view.view = true
    const check = makeCell(
      'quality',
      'controle',
      JSON.stringify({ kind: 'required', column: 'prix', severity: 'warning' }),
      [view.id],
    )
    const doc = blank('Prix de départ', [table, view, check])
    const file = exportJupyter(doc)
    const saved = JSON.parse(file)
    expect(saved.cells[0].metadata.trame).toEqual({
      id: table.id,
      name: 'ventes',
      type: 'data',
      dependsOn: [],
      delimited: 'csv',
      lakeId: table.lakeId,
    })
    expect(saved.cells[0].source).toBe('')
    expect(saved.cells[1].metadata.trame.view).toBe(true)
    expect(saved.cells[2].cell_type).toBe('raw')
    expect(importJupyter(file, 'prix.ipynb').doc).toEqual(doc)
  })

  it('valide les métadonnées des vues et des tables avec les règles du carnet', () => {
    const sql = makeCell('sql', 'requete', 'SELECT 1')
    const file = JSON.parse(exportJupyter(blank('Test', [sql])))
    const saved = file.cells[0].metadata.trame
    saved.view = true
    expect(() => importJupyter(JSON.stringify(file), 'test.ipynb')).toThrow(/DuckDB/)
    delete saved.view
    saved.lakeId = 'a'.repeat(64)
    expect(() => importJupyter(JSON.stringify(file), 'test.ipynb')).toThrow(/table versionnée/)
  })

  it('reconnaît une cellule Rust et prévient que le calcul requiert Podman', () => {
    const file = JSON.stringify({ nbformat: 4, cells: [{ cell_type: 'code', source: '%%rust\n42' }] })
    const { doc, warnings } = importJupyter(file, 'essai.ipynb')
    expect(doc.cells[0]).toMatchObject({ type: 'rust', source: '42' })
    expect(warnings.join(' ')).toContain('Podman')
  })

  it('importe les lignes Jupyter et écarte les données produites ou non exécutables', () => {
    const base = {
      nbformat: 4,
      nbformat_minor: 3,
      metadata: { kernelspec: { name: 'python3' }, widgets: { token: 'privé' } },
      cells: [
        {
          cell_type: 'markdown',
          source: ['# Titre\n', 'Exemple'],
          attachments: { 'image.png': 'privé' },
        },
        { cell_type: 'code', source: ['a=4\n', 'a'], outputs: [{ text: 'privé' }] },
        { cell_type: 'code', source: '%%sql\nSELECT 2' },
        { cell_type: 'code', source: '%%bash\nwhoami' },
        {
          cell_type: 'code',
          source: 'let x: number',
          metadata: { vscode: { languageId: 'typescript' } },
        },
        { cell_type: 'raw', source: '**abc**' },
      ],
    }
    const { doc, warnings } = importJupyter('\ufeff' + JSON.stringify(base), 'Mon carnet.IPYNB')
    expect(doc.title).toBe('Mon carnet')
    expect(doc.cells.map((c) => c.type)).toEqual([
      'markdown',
      'python',
      'sql',
      'markdown',
      'typescript',
      'markdown',
    ])
    expect(doc.cells[1].source).toBe('a=4\na')
    expect(doc.cells[2].source).toBe('SELECT 2')
    expect(doc.cells[3].source).toContain('%%bash\nwhoami')
    expect(JSON.stringify(doc)).not.toContain('privé')
    expect(warnings.join(' ')).toMatch(/sorties/)
  })

  it('préserve les modifications du texte faites dans Jupyter', () => {
    const doc = blank('TS', [makeCell('typescript', 'test', '1')])
    const nb = JSON.parse(exportJupyter(doc))
    expect(nb.metadata.kernelspec.name).toBe('deno')
    nb.cells[0].source = ['2 + ', '5']
    expect(importJupyter(JSON.stringify(nb), 'test.ipynb').doc.cells[0].source).toBe('2 + 5')
  })

  it('reconnaît le noyau IRkernel sans exécuter les sorties et conserve un carnet R exécutable', () => {
    const nb = {
      nbformat: 4,
      metadata: { kernelspec: { name: 'ir' } },
      cells: [{ cell_type: 'code', source: 'x <- 1', outputs: [{ text: 'privé' }] }],
    }
    const { doc, warnings } = importJupyter(JSON.stringify(nb), 'R.ipynb')
    expect(doc.cells[0]).toMatchObject({ type: 'r', source: 'x <- 1' })
    expect(warnings.join(' ')).toContain('Podman')
    expect(JSON.parse(exportJupyter(doc))).toMatchObject({
      metadata: { kernelspec: { name: 'ir', language: 'R' } },
      cells: [{ cell_type: 'code', source: 'x <- 1', outputs: [] }],
    })
  })

  it('ne requalifie pas un langage inconnu en Python', () => {
    const nb = {
      nbformat: 4,
      metadata: { kernelspec: { language: 'julia' } },
      cells: [{ cell_type: 'code', source: 'x = 1' }],
    }
    expect(importJupyter(JSON.stringify(nb), 'test.ipynb').doc.cells[0]).toMatchObject({
      type: 'markdown',
    })
  })

  it('refuse les champs sources invalides et les graphes Trame falsifiés', () => {
    expect(() => importJupyter('{', 'test')).toThrow(/JSON/)
    expect(() => importJupyter('{"nbformat":3}', 'test')).toThrow(/nbformat 4/)
    expect(() =>
      importJupyter('{"nbformat":4,"cells":[{"cell_type":"code","source":[42]}]}', 'test'),
    ).toThrow(/source/)
    const doc = blank('Python', [makeCell('python', 'code', '1')])
    const nb = JSON.parse(exportJupyter(doc))
    nb.cells[0].metadata.trame.dependsOn = [doc.cells[0].id]
    expect(() => importJupyter(JSON.stringify(nb), 'test')).toThrow(/Cycle/)
  })
})

it('conserve une branche désactivée sans code exécutable dans Jupyter', () => {
  const source = makeCell('python', 'base', '42')
  source.disabled = true
  const consumer = makeCell('python', 'total', 'base+1', [source.id])
  const doc = blank('Test', [source, consumer, makeCell('python', 'independant', '1+2')])
  const file = exportJupyter(doc)
  const saved = JSON.parse(file)
  expect(saved.cells.map((c: { cell_type: string }) => c.cell_type)).toEqual(['raw', 'raw', 'code'])
  expect(importJupyter(file, 'test.ipynb').doc).toEqual(doc)
})
