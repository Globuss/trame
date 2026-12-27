import { createRequire } from 'node:module'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { runSql } from '../../../../libs/kernels/src/sql'
import { readTables } from './tabular'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')

function salesCsv() {
  const csv = [
    '\uFEFFRéf article;Qté vendue;"Nom ""client""";Remise (€)',
    '0007;2;"Café ""Chez Zoé""; Paris";1,50',
    '0009;3;L’Atelier d’été;',
  ].join('\r\n')
  return new File([csv], 'Ventes "été".csv', { type: 'text/csv' })
}

// Petit classeur Office Open XML, sans classeur binaire ni accès au réseau.
function workbook(unusable = false) {
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const pack = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
  const sheet = (rows: string) =>
    strToU8(`<worksheet xmlns="${main}"><sheetData>${rows}</sheetData></worksheet>`)
  const files = zipSync({
    '[Content_Types].xml':
      strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="xml" ContentType="application/xml"/>
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/>
      <Override PartName="/xl/worksheets/sheet2.xml" ContentType="${type}.worksheet+xml"/>
    </Types>`),
    '_rels/.rels': strToU8(`<Relationships xmlns="${pack}">
      <Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/>
    </Relationships>`),
    'xl/workbook.xml': strToU8(`<workbook xmlns="${main}" xmlns:r="${office}"><sheets>
      <sheet name="Stock de réserve" sheetId="1" r:id="rId1"/>
      <sheet name="Tarifs &quot;été&quot;" sheetId="2" r:id="rId2"/>
    </sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="${pack}">
      <Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/>
      <Relationship Id="rId2" Type="${office}/worksheet" Target="worksheets/sheet2.xml"/>
    </Relationships>`),
    'xl/worksheets/sheet1.xml': sheet(`
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>Réf article</t></is></c>
        <c r="B1" t="inlineStr"><is><t>${unusable ? 'Réf article' : 'En stock'}</t></is></c>
      </row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>0007</t></is></c><c r="B2" t="b"><v>1</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>0009</t></is></c><c r="B3" t="b"><v>0</v></c></row>
    `),
    'xl/worksheets/sheet2.xml': sheet(`
      <row r="1">
        <c r="A1" t="inlineStr"><is><t>Réf article</t></is></c>
        <c r="B1" t="inlineStr"><is><t>Prix "TTC"</t></is></c>
      </row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>0007</t></is></c><c r="B2"><v>12.75</v></c></row>
      <row r="3"><c r="A3" t="inlineStr"><is><t>0009</t></is></c><c r="B3"><v>10</v></c></row>
    `),
  })
  return new File([new Uint8Array(files)], 'Catalogue été.xlsx', { type: type + '.sheet' })
}

describe('Interroger dans SQLite les tableaux importés localement', () => {
  it('signale une page inutilisable tout en laissant sélectionner une autre feuille valide', async () => {
    const skipped: string[] = []
    const sheets = await readTables(workbook(true), (issue) => skipped.push(issue))
    expect(sheets.map((s) => s.name)).toEqual(['Tarifs "été"'])
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/Stock de réserve.*double/)
  })
  it('préserve les séparateurs et guillemets du CSV, les codes texte, les décimales et les valeurs manquantes', async () => {
    const [sales] = await readTables(salesCsv())
    const { value } = await runSql(
      `
      SELECT "Réf article" AS code, "Nom ""client""" AS client, "Remise (€)" AS remise
      FROM "Ventes ""été"".csv" ORDER BY code
    `,
      { [sales.name]: sales.rows },
      wasm,
    )
    expect(value).toEqual([
      { code: '0007', client: 'Café "Chez Zoé"; Paris', remise: 1.5 },
      { code: '0009', client: 'L’Atelier d’été', remise: null },
    ])
  })

  it('distingue les feuilles XLSX et joint leurs colonnes accentuées, y compris les booléens', async () => {
    const sheets = await readTables(workbook())
    expect(sheets.map((s) => s.name)).toEqual(['Stock de réserve', 'Tarifs "été"'])
    const inputs = Object.fromEntries(sheets.map((s) => [s.name, s.rows]))
    const { value } = await runSql(
      `
      SELECT "Réf article" AS code, "Prix ""TTC""" AS prix
      FROM "Tarifs ""été""" JOIN "Stock de réserve" USING ("Réf article")
      WHERE "En stock" = 1
    `,
      inputs,
      wasm,
    )
    expect(value).toEqual([{ code: '0007', prix: 12.75 }])
  })

  it('importe le CSV et une feuille choisie dans une même requête sans laisser de table persistante', async () => {
    const [sales] = await readTables(salesCsv())
    const sheets = await readTables(workbook())
    const prices = sheets.find((sheet) => sheet.name === 'Tarifs "été"')!
    const { value } = await runSql(
      `
      SELECT SUM("Qté vendue" * "Prix ""TTC""" - COALESCE("Remise (€)", 0)) AS "Total réglé"
      FROM ventes JOIN tarifs USING ("Réf article")
    `,
      { ventes: sales.rows, tarifs: prices.rows },
      wasm,
    )
    expect(value).toEqual([{ 'Total réglé': 54 }])
    await expect(runSql('SELECT * FROM ventes', {}, wasm)).rejects.toThrow(/no such table/)
  })
})
