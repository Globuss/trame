import { strToU8, zipSync } from 'fflate'
import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { asTable, readTables, toCsv } from './tabular'

function csv(text: string) {
  return new File([text], 'commandes.csv')
}

// Deux feuilles, des libellés, un identifiant Excel formaté et une formule mise en cache.
function workbook(lastCell = 'B2') {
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
        '/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="' +
        office +
        '/styles" Target="styles.xml"/>' +
        '</Relationships>',
    ),
    'xl/styles.xml': strToU8(
      '<styleSheet xmlns="' +
        main +
        '"><numFmts count="1"><numFmt numFmtId="164" formatCode="00000"/>' +
        '</numFmts><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(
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
