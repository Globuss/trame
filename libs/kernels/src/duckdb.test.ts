import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_SCHEMA_COLUMNS } from '@trame/execution-contract'
import { runDuckDB } from './duckdb'

import { DuckWorker } from './duckdbWorker.fixture'

describe('DuckDB-Wasm dans un worker local', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', DuckWorker)
    vi.stubGlobal(
      'Function',
      new Proxy(Function, {
        construct() {
          throw new Error('Compilation dynamique interdite par la CSP.')
        },
      }),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('ingère les valeurs typées via Arrow, conserve les identifiants et joint plusieurs sources', async () => {
    const result = await runDuckDB(
      'SELECT id, SUM(prix * quantite) AS total, count(*) AS n FROM ventes JOIN produits USING(id) GROUP BY id',
      {
        ventes: [
          { id: '0001', quantite: 2 },
          { id: '0001', quantite: 3 },
        ],
        produits: [
          { id: '0001', prix: 6 },
          { id: '1', prix: 9 },
        ],
      },
    )
    expect(result).toMatchObject({ value: [{ id: '0001', total: 30, n: 2 }], stdout: '' })
    expect(result.schema?.columns.map(({ name }) => name)).toEqual(['id', 'total', 'n'])
  }, 20_000)

  it('traite les guillemets, les clés manquantes, les valeurs imbriquées et les listes vides', async () => {
    const result = await runDuckDB(
      'SELECT "li""bellé", actif, infos, (SELECT count(*) FROM vide) AS n FROM "l""été" ORDER BY actif NULLS LAST',
      {
        'l"été': [{ 'li"bellé': "l'été", actif: true, infos: { x: 2 } }, { 'li"bellé': '42' }],
        vide: [],
      },
    )
    expect(result.value).toEqual([
      { 'li"bellé': "l'été", actif: true, infos: '{"x":2}', n: 0 },
      { 'li"bellé': '42', actif: null, infos: null, n: 0 },
    ])
  }, 20_000)

  it('préserve les décimales et les grands entiers sous une forme JSON exacte', async () => {
    const result = await runDuckDB(
      `SELECT -0.02 AS prix, 9007199254740993::BIGINT AS grand,
      -12345678901234567890.12 AS exact, DATE '2024-01-03' AS jour,
      TIME '14:23:45.123456' AS heure, [1,2] AS liste`,
      {},
    )
    expect(result.value).toEqual([
      {
        prix: -0.02,
        grand: '9007199254740993',
        exact: '-12345678901234567890.12',
        jour: '2024-01-03',
        heure: '14:23:45.123456',
        liste: [1, 2],
      },
    ])
  }, 20_000)

  it('lit le schéma Arrow même pour une sélection vide et garde l’ordre des colonnes', async () => {
    const result = await runDuckDB(
      `SELECT 1::BIGINT AS "10", 2::UINTEGER AS "2", 0::DECIMAL(20,4) AS prix,
        DATE '2024-01-03' AS jour, NULL::DOUBLE AS poids, true AS actif WHERE FALSE`,
      {},
    )
    expect(result.value).toEqual([])
    expect(result.schema).toEqual({
      format: 'arrow',
      columns: [
        { name: '10', type: 'INT64', nullable: true },
        { name: '2', type: 'UINT32', nullable: true },
        { name: 'prix', type: 'DECIMAL(20,4)', nullable: true },
        { name: 'jour', type: 'DATE', nullable: true },
        { name: 'poids', type: 'FLOAT64', nullable: true },
        { name: 'actif', type: 'BOOL', nullable: true },
      ],
    })
  }, 20_000)

  it('décrit les types imbriqués sans recopier leurs sous-champs ni leurs valeurs', async () => {
    const result = await runDuckDB(
      "SELECT {'identifiant_prive': 'confidentiel'} AS fiche, [1,2] AS liste",
      {},
    )
    expect(result.schema).toEqual({
      format: 'arrow',
      columns: [
        { name: 'fiche', type: 'STRUCT', nullable: true },
        { name: 'liste', type: 'LIST', nullable: true },
      ],
    })
  }, 20_000)

  it('distingue la limite des colonnes du schéma de celle des lignes affichées', async () => {
    const columns = Array.from({ length: MAX_SCHEMA_COLUMNS + 1 }, (_, i) => '1 AS c' + i)
    const result = await runDuckDB('SELECT ' + columns.join(', '), {}, {}, true)
    expect(result.schema?.columns).toHaveLength(MAX_SCHEMA_COLUMNS)
    expect(result.schema?.truncated).toBe(true)
    expect(result.truncated).toBeUndefined()
    expect(result.value).toEqual([expect.objectContaining({ ['c' + MAX_SCHEMA_COLUMNS]: 1 })])
  }, 20_000)

  it('verrouille les réglages et refuse la lecture arbitraire des fichiers', async () => {
    await expect(runDuckDB('SET lock_configuration = false', {})).rejects.toThrow(/locked/)
    await expect(runDuckDB('LOAD parquet', {})).rejects.toThrow(/disabled/)
    await expect(runDuckDB("SELECT * FROM read_csv_auto('interdit.csv')", {})).rejects.toThrow(
      /disabled/,
    )
  }, 20_000)

  it('sérialise un SELECT sans l’exécuter et ne charge JSON que sur demande', async () => {
    vi.stubGlobal('self', { location: new URL('https://trame.invalid/') })
    const status = "SELECT loaded FROM duckdb_extensions() WHERE extension_name = 'json'"
    expect((await runDuckDB(status, {})).value).toEqual([{ loaded: false }])
    const { value } = await runDuckDB(
      "SELECT JSON_SERIALIZE_SQL('SELECT montant AS total FROM ventes') AS syntaxe, current_setting('enable_external_access') AS externe",
      {},
    )
    expect(value).toEqual([{ syntaxe: expect.any(String), externe: false }])
    const [{ syntaxe }] = value as { syntaxe: string }[]
    expect(JSON.parse(syntaxe)).toMatchObject({
      error: false,
      statements: [
        {
          node: {
            type: 'SELECT_NODE',
            select_list: [{ alias: 'total' }],
            from_table: { table_name: 'ventes' },
          },
        },
      ],
    })
    const text = syntaxe.replaceAll("'", "''")
    const restored = await runDuckDB("SELECT json_deserialize_sql('" + text + "') AS sql", {})
    expect(restored.value).toEqual([{ sql: expect.stringMatching(/montant AS total FROM ventes/i) }])
  }, 20_000)

  it('arrête la collecte en flux au plafond UTF-8 de 2 Mio', async () => {
    await expect(runDuckDB("SELECT repeat('é', 512) AS texte FROM range(10000)", {})).rejects.toThrow(
      /2 Mio/,
    )
  }, 20_000)

  it('ne signale un aperçu qu’à partir de la 10 001e ligne', async () => {
    const complete = await runDuckDB('SELECT * FROM range(10000)', {}, {}, true)
    expect(complete.value).toHaveLength(10_000)
    expect(complete.truncated).toBeUndefined()
    const preview = await runDuckDB('SELECT * FROM range(10001)', {}, {}, true)
    expect(preview).toEqual({
      value: Array.from({ length: 50 }, (_, range) => ({ range })),
      stdout: '',
      truncated: true,
      schema: { format: 'arrow', columns: [{ name: 'range', type: 'INT64', nullable: true }] },
    })
    const strict = await runDuckDB('SELECT * FROM range(10001)', {})
    expect(strict.value).toHaveLength(10_001)
    expect(strict.truncated).toBeUndefined()
  }, 20_000)

  it('réduit l’aperçu en fonction du poids UTF-8 sans couper une ligne', async () => {
    const source = "SELECT repeat('é', 500000) AS texte FROM range(3)"
    const result = await runDuckDB(source, {}, {}, true)
    expect(result.truncated).toBe(true)
    expect(result.value).toHaveLength(2)
    expect(Buffer.byteLength(JSON.stringify(result.value))).toBeLessThan(2 * 1024 * 1024)
    await expect(runDuckDB("SELECT repeat('é', 1048576) AS texte", {}, {}, true)).rejects.toThrow(
      /2 Mio/,
    )
  }, 20_000)

  it('ne masque pas une erreur de conversion tardive derrière un aperçu', async () => {
    const source = "SELECT CASE WHEN i = 99 THEN 'NaN'::DOUBLE ELSE i END FROM range(100) t(i)"
    await expect(runDuckDB(source, {}, {}, true)).rejects.toThrow(/non finie/)
  }, 20_000)

  it('joint un CSV point-virgule, un TSV et des entrées Arrow sans exposer les noms des fichiers', async () => {
    const ventes = new File(
      ['\uFEFFid;"li""bellé";quantite\r\n1;"L’été; à ""Lyon""";2\r\n2;Paris;1\r\n'],
      "données privées ' ;.CSV",
    )
    const tarifs = new File(['id\tprix\tlibelle\n1\t12.5\tville, région\n2\t6\tParis\n'], 'coûts.TsV')
    const result = await runDuckDB(
      `SELECT "li""bellé" AS ville, libelle, prix * quantite * facteur AS total,
        list_sort(current_setting('allowed_paths')) AS chemins
       FROM ventes JOIN tarifs USING (id) CROSS JOIN param WHERE id = 1`,
      { param: [{ facteur: 2 }] },
      { ventes, tarifs },
    )
    expect(result.value).toEqual([
      {
        ville: 'L’été; à "Lyon"',
        libelle: 'ville, région',
        total: 50,
        chemins: ['_trame_file_0.csv', '_trame_file_1.tsv'],
      },
    ])
  }, 20_000)

  it('agrège un CSV au-delà du budget d’import sans le matérialiser dans le carnet', async () => {
    const n = 250_000
    const file = new File(['id,prix,produit\n', '1,12.5,"produit, bleu"\n'.repeat(n)], 'grand.csv')
    expect(file.size).toBeGreaterThan(5 * 1024 * 1024)
    const read = vi.spyOn(file, 'arrayBuffer')
    const result = await runDuckDB(
      'SELECT count(*) AS n, sum(prix) AS total FROM lignes',
      {},
      { lignes: file },
    )
    expect(result.value).toEqual([{ n, total: n * 12.5 }])
    expect(result.schema).toEqual({
      format: 'arrow',
      columns: [
        { name: 'n', type: 'INT64', nullable: true },
        { name: 'total', type: 'FLOAT64', nullable: true },
      ],
    })
    expect(read).not.toHaveBeenCalled()
  }, 20_000)

  it('limite toujours les chemins aux seules sources autorisées en présence d’un CSV', async () => {
    const files = { ventes: new File(['id,prix\n1,5\n'], 'privé.csv') }
    await expect(runDuckDB("SELECT * FROM read_csv('interdit.csv')", {}, files)).rejects.toThrow(
      /disabled/,
    )
  }, 20_000)

  it('refuse les caractères non UTF-8 sans renvoyer le contenu de la ligne', async () => {
    const file = new File(['id,nom\n1,confidentiel', new Uint8Array([0xff]), '\n'], 'privé.csv')
    await expect(runDuckDB('SELECT * FROM ventes', {}, { ventes: file })).rejects.toThrow(
      /^Encodage invalide à la ligne 2\. Enregistrez le fichier CSV ou TSV en UTF-8\.$/,
    )
  }, 20_000)

  const extension = new URL(
    '../../../apps/web/public/kernels/duckdb/v1.5.4/wasm_eh/parquet.duckdb_extension.wasm',
    import.meta.url,
  )
  it.runIf(existsSync(extension))(
    'combine un CSV et un Parquet avec l’extension locale préparée par npm run assets',
    async () => {
      vi.stubGlobal('self', { location: new URL('https://trame.invalid/') })
      // Fichier de 196 octets produit en mémoire par DuckDB 1.5.4 avec SELECT 123 AS prix.
      const bytes = Buffer.from(
        'UEFSMRUAFRQVFCwVAhUAFQYVBgAAAgAAAAIBewAAABUCGSw1ABgNZHVja2RiX3NjaGVtYRUCABUCJQIYBHByaXglIgAWAhkcGRwmABwVAhkVABkYBHByaXgVABYCFjYWNiYIPBgEewAAABgEewAAABYAKAR7AAAAGAR7AAAAEREAAAAWNhYCJggWNgAoKER1Y2tEQiB2ZXJzaW9uIHYxLjUuNCAoYnVpbGQgMDhlMzRjNDQ3YikZHBwAAACdAAAAUEFSMQ==',
        'base64',
      )
      const file = new File([bytes], "l'été.parquet")
      const result = await runDuckDB(
        'SELECT prix * n * facteur AS total FROM achats CROSS JOIN param CROSS JOIN taux',
        { param: [{ n: 2 }] },
        { taux: new File(['facteur\n3\n'], 'taux.csv'), achats: file },
      )
      expect(result.value).toEqual([{ total: 738 }])
    },
    20_000,
  )
})
