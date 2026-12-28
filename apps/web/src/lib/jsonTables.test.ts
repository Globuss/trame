import { createRequire } from 'node:module'
import { describe, expect, it, vi } from 'vitest'
import { runSql } from '../../../../libs/kernels/src/sql'
import { parseJsonTables, readJsonTables } from './jsonTables'
import { maxRows, maxTableBytes, maxUploadBytes } from './tableBounds'
import { readTables } from './tabular'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')
const parse = (text: string) => parseJsonTables(text, 'donnees.json')

describe('Importer des données JSON', () => {
  it('garde les types et uniformise les champs absents sans perdre les identifiants longs', async () => {
    const text =
      '\uFEFF[{"id":1234567890123456789,"code":"0034","prix":23.7},{"id":42,"actif":false,"prix":0}]'
    const [table] = await readJsonTables(new File([text], 'Commandes.JSON'))
    expect(table).toEqual({
      name: 'Commandes.JSON',
      rows: [
        { id: '1234567890123456789', code: '0034', prix: 23.7, actif: null },
        { id: '42', code: null, prix: 0, actif: false },
      ],
    })
    expect(Object.keys(table.rows[0])).toEqual(Object.keys(table.rows[1]))
  })

  it('refuse de tronquer un grand entier en l’absence du texte source natif', () => {
    const original = JSON.parse
    const legacy = vi
      .spyOn(JSON, 'parse')
      .mockImplementation((text, revive) =>
        original(text, (key, value) => (revive ? revive(key, value) : value)),
      )
    try {
      expect(() => parse('{"id":9007199254740993}')).toThrow(/guillemets/)
      expect(parse('{"id":"9007199254740993"}')[0].rows).toEqual([{ id: '9007199254740993' }])
    } finally {
      legacy.mockRestore()
    }
  })

  it('accepte une ligne unique et plusieurs collections dans une réponse d’API', () => {
    expect(parse('{"article":"café","tags":["A","B"]}')).toEqual([
      { name: 'donnees.json', rows: [{ article: 'café', tags: '["A","B"]' }] },
    ])
    expect(parse('{"data":[{"nom":"Zoé"}],"meta":{"page":2}}')).toEqual([
      { name: 'data', rows: [{ nom: 'Zoé' }] },
    ])
    expect(parse('{"clients":[{"id":1}],"vide":[],"ventes":[{"total":7}]}')).toEqual([
      { name: 'clients', rows: [{ id: 1 }] },
      { name: 'ventes', rows: [{ total: 7 }] },
    ])
  })

  it.each(['JSONL', 'ndjson'])(
    'lit les objets .%s et conserve le numéro physique des lignes invalides',
    async (ext) => {
      const name = 'journal.' + ext
      const file = new File(['\uFEFF{"nom":"début"}\r\n  \r\n{"nom":"fin","prix":2}\n'], name)
      expect(await readTables(file)).toEqual([
        {
          name,
          rows: [
            { nom: 'début', prix: null },
            { nom: 'fin', prix: 2 },
          ],
        },
      ])
      expect(() => parseJsonTables('{"nom":"ok"}\n\n{"nom":}', name)).toThrow(/Ligne 3.*JSON invalide/)
      expect(() => parseJsonTables('{"nom":"ok"}\n[]', name)).toThrow(/Ligne 2.*objet JSON/)
    },
  )

  it('exploite les sous-objets, les groupes et les colonnes manquantes dans SQLite', async () => {
    const [{ rows }] = parse(
      JSON.stringify([
        { client: { ville: 'Lyon' }, montant: 2, article: 1 },
        { client: { ville: 'Lyon' }, montant: 3 },
        { client: { ville: 'Lille' }, montant: 1, article: 2 },
      ]),
    )
    const { value } = await runSql(
      "SELECT json_extract(client, '$.ville') AS ville, sum(montant) AS total, count(article) AS articles FROM ventes GROUP BY ville ORDER BY ville",
      { ventes: rows },
      wasm,
    )
    expect(value).toEqual([
      { ville: 'Lille', total: 1, articles: 1 },
      { ville: 'Lyon', total: 5, articles: 1 },
    ])
  })

  it.each([
    ['  ', /vide/],
    ['{"id":', /JSON invalide/],
    ['3', /liste d’objets/],
    ['[]', /Aucune ligne/],
    ['[{},1]', /objet/],
    ['{}', /colonne/],
    ['{" ":4}', /colonne/],
    ['{"a":1,"A":2}', /même nom/],
    ['{"id":1e9999}', /hors plage/],
    ['{"client":{"__proto__":{}}}', /réservée/],
    ['{"constructor":true}', /réservée/],
    ['{"prototype":1}', /réservée/],
    ['{"schemaVersion":1,"cells":[{"source":"1"}]}', /carnet/],
    ['{"nbformat":4,"cells":[]}', /carnet/],
  ])('refuse la structure incompatible numéro %#', (text, error) => {
    expect(() => parse(text)).toThrow(error)
  })

  it('borne la taille avant lecture, la projection rectangulaire et le résultat encodé en UTF-8', async () => {
    const oversized = new File([], 'grand.json')
    Object.defineProperty(oversized, 'size', { value: maxUploadBytes + 1 })
    const read = vi.spyOn(oversized, 'arrayBuffer')
    await expect(readJsonTables(oversized)).rejects.toThrow(/5 Mio/)
    expect(read).not.toHaveBeenCalled()
    await expect(readJsonTables(new File([new Uint8Array([0xff])], 'ancien.json'))).rejects.toThrow(
      /UTF-8/,
    )
    expect(() => parse(JSON.stringify(Array(maxRows + 1).fill({ n: 1 })))).toThrow(/20 000/)
    expect(() => parse(JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ [i]: i }))))).toThrow(
      /200 colonnes/,
    )
    expect(() =>
      parse(JSON.stringify(Array.from({ length: 501 }, (_, i) => ({ [i % 200]: i })))),
    ).toThrow(/100 000/)
    expect(() => parse(JSON.stringify({ nom: 'é'.repeat(maxTableBytes / 2) }))).toThrow(/2 Mio/)
  })
})
