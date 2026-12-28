import { strToU8, zipSync } from 'fflate'
import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { excelPreview, excelTable, readWorkbook } from './excel'
import { asTable, readTables, toCsv } from './tabular'

function csv(text: string) {
  return new File([text], 'commandes.csv')
}

// Deux feuilles, des libellés, un identifiant Excel formaté et une formule mise en cache.
function workbook(lastCell = 'B2', firstSheet?: string) {
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const files = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook xmlns="' +
        main +
        '" xmlns:r="' +
        office +
        '"><sheets>' +
        '<sheet name="Expéditions" sheetId="1" r:id="rId1"/>' +
        '<sheet name="Stocks" sheetId="2" r:id="rId2"/>' +
        '</sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' +
        office +
        '/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="' +
        office +
        '/worksheet" Target="/xl/worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="' +
        office +
        '/styles" Target="styles.xml"/>' +
        '<Relationship Id="rId4" Type="' +
        office +
        '/sharedStrings" Target="sharedStrings.xml"/>' +
        '</Relationships>',
    ),
    'xl/sharedStrings.xml': strToU8(
      '<sst xmlns="' + main + '"><si><t>code postal</t></si><si><t>01230</t></si></sst>',
    ),
    'xl/styles.xml': strToU8(
      '<styleSheet xmlns="' +
        main +
        '"><numFmts count="1"><numFmt numFmtId="164" formatCode="00000"/>' +
        '</numFmts><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      firstSheet ??
        '<worksheet xmlns="' +
          main +
          '"><sheetData><row r="1">' +
          '<c r="A1" t="inlineStr"><is><t>code</t></is></c>' +
          '<c r="B1" t="inlineStr"><is><t>livré</t></is></c>' +
          '<c r="C1" t="inlineStr"><is><t>date</t></is></c>' +
          '</row><row r="2"><c r="A2" s="1"><v>7</v></c><c r="B2" t="b"><v>1</v></c>' +
          '<c r="C2" t="d"><v>2026-03-01</v></c></row></sheetData></worksheet>',
    ),
    'xl/worksheets/sheet2.xml': strToU8(
      '<worksheet xmlns="' +
        main +
        '"><sheetData><row r="1">' +
        '<c r="A1" t="inlineStr"><is><t>id</t></is></c>' +
        '<c r="B1" t="inlineStr"><is><t>stock</t></is></c>' +
        '</row><row r="2"><c r="A2"><v>1234567890123456789</v></c>' +
        '<c r="' +
        lastCell +
        '"><f>20+22</f><v>42</v></c></row></sheetData></worksheet>',
    ),
  })
  return new File([new Uint8Array(files)], 'entrepot.xlsx')
}

describe('Charger un tableau local', () => {
  it('lit le CSV français avec décimales, accents, séparateurs cités et identifiants longs', async () => {
    const file = csv(
      '\uFEFFcode;client;montant;note\r\n0005;1234567890123456789;23,90;"café; sucre"\r\n',
    )
    const [table] = await readTables(file)
    expect(table.rows).toEqual([
      { code: '0005', client: '1234567890123456789', montant: 23.9, note: 'café; sucre' },
    ])
  })

  it('préserve les accents Windows et les cellules vides', async () => {
    const bytes = new Uint8Array([0x69, 0x64, 0x2c, 0x6e, 0x6f, 0x6d, 0x0a, 0x2c, 0xe9])
    const [table] = await readTables(new File([bytes], 'catalogue.CSV'))
    expect(table.rows).toEqual([{ id: null, nom: 'é' }])
  })

  it('respecte les tabulations des TSV malgré les virgules des titres et des nombres', async () => {
    const file = new File(['code, site\tmontant\n0007\t1,5\n'], 'factures.TSV')
    const [table] = await readTables(file)
    expect(table.rows).toEqual([{ 'code, site': '0007', montant: 1.5 }])
  })

  it('reconnaît les titres cités et les décimales dans un fichier à une colonne', async () => {
    const [table] = await readTables(csv('"prix; TTC",achat\n1,2'))
    expect(table.rows).toEqual([{ 'prix; TTC': 1, achat: 2 }])
    const [amounts] = await readTables(csv('montant\n25,40'))
    expect(amounts.rows).toEqual([{ montant: 25.4 }])
  })

  it('retourne les deux onglets XLSX et leurs valeurs sans évaluer les formules', async () => {
    expect(await readTables(workbook())).toEqual([
      { name: 'Expéditions', rows: [{ code: '00007', livré: true, date: '2026-03-01' }] },
      { name: 'Stocks', rows: [{ id: '1234567890123456789', stock: 42 }] },
    ])
  })

  it('refuse une feuille XLSX avec des cellules trop éloignées les unes des autres', async () => {
    await expect(readTables(workbook('ZZ2'))).rejects.toThrow(/200 colonnes/)
    const distant = workbook(
      'B2',
      `<worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData><row r="1"><c x:r="Z&#90;1"><v>10</v></c></row></sheetData>
      </worksheet>`,
    )
    await expect(readTables(distant)).rejects.toThrow(/200 colonnes/)
  })

  it('lit les chaînes partagées et garde les lignes vides avant les titres', async () => {
    const file = workbook(
      'B2',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <dimension ref="D7:D8"/>
        <sheetData>
          <row r="7"><c r="D7" t="s"><v>0</v></c></row>
          <row r="8"><c r="D8" t="s"><v>1</v></c></row>
        </sheetData>
      </worksheet>`,
    )
    const [sheet] = await readWorkbook(file)
    expect(sheet.headerRow).toBe(7)
    expect(excelTable(sheet).rows).toEqual([{ 'code postal': '01230' }])
  })

  it('distingue un titre fusionné des en-têtes et respecte les numéros de ligne Excel', async () => {
    const file = workbook(
      'B2',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData>
        <row r="1"><c r="A1" t="inlineStr"><is><t>Bilan des ventes</t></is></c></row>
        <row r="3">
          <c r="B3" t="inlineStr"><is><t>code</t></is></c>
          <c r="D3" t="inlineStr"><is><t>prix</t></is></c>
          <c r="E3" t="inlineStr"><is><t>total</t></is></c>
          <c r="F3" t="inlineStr"><is><t>taxe</t></is></c>
          <c r="G3" t="inlineStr"><is><t>date</t></is></c>
          <c r="H3" t="inlineStr"><is><t>validé</t></is></c>
        </row>
        <row r="4">
          <c r="B4" s="1"><v>42</v></c>
          <c r="D4"><v>1.503E-12</v></c>
          <c r="E4"><f>20+22</f><v>42</v></c>
          <c r="F4"><f>1+2</f><v></v></c>
          <c r="G4" s="2"><v>45292</v></c>
          <c r="H4" t="b"><v>0</v></c>
        </row>
        <row r="6">
          <c r="B6" t="inlineStr"><is><t>00046</t></is></c>
          <c r="D6"><v>0</v></c>
          <c r="F6" t="e"><v>#N/A</v></c>
        </row>
      </sheetData>
      <mergeCells count="1"><mergeCell ref="A1:H1"/></mergeCells>
    </worksheet>`,
    )
    const [sheet] = await readWorkbook(file)
    expect(sheet.headerRow).toBe(3)
    const preview = excelPreview(sheet, sheet.headerRow, 1)
    expect(preview).toMatchObject({ rowCount: 2, columnCount: 6 })
    expect(preview.warnings[0]).toMatch(/2 cellules.*résultat enregistré/)
    const rows = [
      { code: '00042', prix: 1.503e-12, total: 42, taxe: null, date: '2024-01-01', validé: false },
      { code: '00046', prix: 0, total: null, taxe: null, date: null, validé: null },
    ]
    expect(preview.rows).toEqual(rows.slice(0, 1))
    expect(excelTable(sheet).rows).toEqual(rows)
    expect(() => excelPreview(sheet, 2)).toThrow(/vide/)
    expect(() => excelTable(sheet, 6)).toThrow(/ligne/)
    expect(excelTable(sheet, 4).rows[0]).toHaveProperty('00042', '00046')
  })

  it('prévisualise les titres corrigés et les colonnes mixtes comme à l’import', () => {
    const sheet = {
      name: 'Frais',
      headerRow: 1,
      warnings: [],
      values: [
        ['Nom', 'nom', 'nom_2', null],
        ['Paris', 'A', 1, 25],
        ['Reims', 'B', 2, 'Offert'],
      ],
    }
    const preview = excelPreview(sheet, 1, 1)
    expect(preview.warnings).toHaveLength(2)
    expect(preview.rows).toEqual([{ Nom: 'Paris', nom_3: 'A', nom_2: 1, 'Colonne 4': '25' }])
    expect(excelTable(sheet).rows[0]).toEqual(preview.rows[0])
  })

  it('ouvre les autres feuilles quand un onglet est trop grand ou illisible', async () => {
    const messages: string[] = []
    const report = (message: string) => messages.push(message)
    const valid = await readWorkbook(workbook('ZZ2'), report)
    expect(valid.map((s) => s.name)).toEqual(['Expéditions'])
    expect(messages[0]).toMatch(/Stocks.*200 colonnes/)

    const broken = workbook(
      'B2',
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetData><row r="1"><c r="A1" t="inconnu"><v>42</v></c></row></sheetData>
    </worksheet>`,
    )
    const [stocks] = await readWorkbook(broken, report)
    expect(excelTable(stocks).rows[0].stock).toBe(42)
    expect(messages[1]).toMatch(/Expéditions.*illisible/)
  })

  it('explique comment convertir un classeur XLS ancien', async () => {
    await expect(readTables(new File([], 'stock.xls'))).rejects.toThrow(/XLSX/)
  })

  it.each([
    ['id,,date\n1,2,3', /titre/],
    ['Code; code \n1;2', /double/],
    ['id,prix\n1,2,3', /colonnes/],
    ['id;prix\n1', /colonnes/],
    ['id,prix\n1,"ouvert', /guillemets/],
    ['id,prix\n', /données/],
    ['id\n' + '1\n'.repeat(20_001), /20 000/],
  ])('refuse une table non exploitable, cas %#', async (text, reason) => {
    await expect(readTables(csv(text))).rejects.toThrow(reason)
  })

  it('refuse une archive illisible ou un fichier trop grand avant son traitement', async () => {
    await expect(readTables(new File(['erreur'], 'essai.xlsx'))).rejects.toThrow(/XLSX/)
    await expect(readTables(csv('a'.repeat(5 * 1024 * 1024 + 1)))).rejects.toThrow(/5 Mio/)
  })
})

describe('Télécharger les résultats', () => {
  it('distingue les listes de lignes des autres résultats', () => {
    expect(asTable([{ quantité: 1 }])).toEqual([{ quantité: 1 }])
    expect(asTable([])).toEqual([])
    for (const other of [null, 'texte', 7, [1, 2], [{}, null], [['x']], { quantité: 2 }]) {
      expect(asTable(other)).toBeNull()
    }
  })

  it('évite de développer un résultat très dispersé en matrice vide', () => {
    const sparse = Array.from({ length: 10_000 }, (_, i) => ({ [i % 100]: i }))
    expect(asTable(sparse)).toBeNull()
    expect(() => toCsv(sparse)).toThrow(/trop grand/)
  })

  it('conserve les codes et les prix en réimportant le CSV exporté', async () => {
    const rows = [
      { code: '00013', prix: -25.5 },
      { code: '00714', prix: 0.05 },
    ]
    const exported = toCsv(rows)
    expect(exported).toContain('-25,5')
    const [table] = await readTables(csv(exported))
    expect(table.rows).toEqual(rows)
  })

  it('neutralise les formules dans tous les champs et conserve les montants négatifs', () => {
    const text = toCsv([
      { '=formule': '  =1+1', code: '001', texte: 'français;\n"oui"', montant: -20 },
      { '=formule': '\t@menu', code: '+1', supplément: '-2+3' },
    ])
    expect(text.startsWith('\uFEFF')).toBe(true)
    expect(Papa.parse(text, { delimiter: ';' }).data).toEqual([
      ["'=formule", 'code', 'texte', 'montant', 'supplément'],
      ["'  =1+1", '001', 'français;\n"oui"', '-20', ''],
      ["'\t@menu", "'+1", '', '', "'-2+3"],
    ])
  })
})

it('ne renvoie que le résumé et les feuilles Excel choisies par le carnet', async () => {
  const { LocalReader } = await import('@/imports/reader')
  const reader = new LocalReader()
  const collection = await reader.open(workbook(), true)
  expect(collection).toEqual({
    kind: 'collection',
    sheets: [
      { name: 'Expéditions', header: { initial: 1, last: 1 } },
      { name: 'Stocks', header: { initial: 1, last: 1 } },
    ],
    skipped: [],
  })
  const preview = await reader.preview({ index: 0, header: 1 })
  expect(preview.rows).toEqual([['00007', 'Oui', '2026-03-01']])
  await expect(reader.collect([{ index: 0, header: 2 }])).rejects.toThrow(/Expéditions.*titres/)
  const tables = await reader.collect([{ index: 1, header: 1 }])
  expect(tables).toEqual([
    { name: 'Stocks', count: 1, source: JSON.stringify([{ id: '1234567890123456789', stock: 42 }]) },
  ])
})
