import { Worker as Thread } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runDuckDB } from './duckdb'

class DuckWorker extends EventTarget {
  readonly thread: Thread
  constructor(path: string) {
    super()
    if (path !== '/kernels/duckdb/duckdb-browser-eh.worker.js')
      throw new Error('Worker DuckDB inattendu.')
    this.thread = new Thread(new URL('./duckdb-node.fixture.cjs', import.meta.url), {
      stderr: true,
      stdout: true,
    })
    // Le worker logue aussi chaque erreur SQL volontairement provoquée par les tests.
    this.thread.stderr.resume()
    this.thread.stdout.resume()
    this.thread.on('message', (data) => this.dispatchEvent(new MessageEvent('message', { data })))
    this.thread.on('error', (error) => this.dispatchEvent(Object.assign(new Event('error'), { error })))
  }
  postMessage(data: unknown, transfer: ArrayBuffer[]) {
    this.thread.postMessage(data, transfer)
  }
  terminate() {
    return this.thread.terminate()
  }
}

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
    expect(result).toEqual({ value: [{ id: '0001', total: 30, n: 2 }], stdout: '' })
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

  it('verrouille les réglages et refuse la lecture arbitraire des fichiers', async () => {
    await expect(runDuckDB('SET lock_configuration = false', {})).rejects.toThrow(/locked/)
    await expect(runDuckDB('LOAD parquet', {})).rejects.toThrow(/disabled/)
    await expect(runDuckDB("SELECT * FROM read_csv_auto('interdit.csv')", {})).rejects.toThrow(
      /disabled/,
    )
  }, 20_000)

  it('arrête la collecte en flux au plafond UTF-8 de 2 Mio', async () => {
    await expect(runDuckDB("SELECT repeat('é', 512) AS texte FROM range(10000)", {})).rejects.toThrow(
      /2 Mio/,
    )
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
