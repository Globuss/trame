import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTablePreview, RevisionRegistry, writableTable, type Cell } from './index'

const data: Cell = { id: 'a', name: 'ventes', type: 'data', source: 'données privées', dependsOn: [] }
const report: Cell = { id: 'b', name: 'rapport', type: 'python', source: 'code privé', dependsOn: ['a'] }
const output = (value: unknown) => ({ value, ms: 2.5 })

afterEach(() => vi.useRealTimers())

describe('Conserver la provenance des calculs', () => {
  it.each([
    [{ parquet: true }, 'Parquet'],
    [{ delimited: 'csv' }, 'CSV'],
    [{ delimited: 'tsv' }, 'TSV'],
  ] as const)('conserve les lignes du fichier %j pour l’affichage uniquement', (fields, format) => {
    const registry = new RevisionRegistry()
    const cell = { ...data, ...fields }
    const rows = [{ prix: 7 }]
    const revision = registry.record(cell, output(rows), [])
    expect(revision).toMatchObject({
      available: true,
      value: rows,
      summary: 'Aperçu du fichier ' + format + ', 1 ligne',
    })
    expect(revision.tabular).toBeUndefined()
    expect(isTablePreview(revision)).toBe(true)
    expect(writableTable(cell)).toBe(false)
    expect(registry.record(data, output(rows), []).tabular).toBe(true)
    expect(registry.get(cell.id, 1)?.tabular).toBeUndefined()
  })

  it('ne traite comme aperçu que l’exécution tronquée d’une requête ordinaire', () => {
    const sql: Cell = { ...data, type: 'sql', engine: 'duckdb' }
    expect(isTablePreview(sql, { view: true })).toBe(true)
    expect(isTablePreview(sql, {})).toBe(false)
    expect(isTablePreview({ ...sql, view: true })).toBe(true)
  })

  it('numérote par cellule et conserve les entrées exactes d’un calcul malgré les changements de nom ou de langage', () => {
    const registry = new RevisionRegistry()
    expect(registry.history(data.id)).toEqual([])
    expect(registry.latest(data.id)).toBeUndefined()
    expect(registry.get(data.id, 1)).toBeUndefined()
    const source = registry.record(data, output([{ prix: 4 }]), [])
    const first = registry.record(report, output(4), [{ cellId: data.id, revision: source.revision }], {
      interactive: true,
    })
    registry.record(data, output([{ prix: 8 }]), [])
    registry.record({ ...report, type: 'sql', name: 'autre' }, output(8), [
      { cellId: data.id, revision: 2 },
    ])
    expect(first).toMatchObject({
      cellId: 'b',
      revision: 1,
      interactive: true,
      ms: 2.5,
      name: 'rapport',
      type: 'python',
      value: 4,
    })
    expect(registry.history('b').map((item) => item.revision)).toEqual([2, 1])
    expect(registry.history().map(({ cellId, revision }) => [cellId, revision])).toEqual([
      ['b', 2],
      ['a', 2],
      ['b', 1],
      ['a', 1],
    ])
    expect(registry.history('').length).toBe(0)
    expect(registry.latest('b')).toMatchObject({
      name: 'autre',
      type: 'sql',
      interactive: false,
      inputs: [{ cellId: 'a', revision: 2 }],
    })
    expect(registry.get('b', 1)?.inputs).toEqual([{ cellId: 'a', revision: 1 }])
    const [input] = first.inputs
    expect(registry.get(input.cellId, input.revision)?.value).toEqual([{ prix: 4 }])
    expect(registry.get('a', 3)).toBeUndefined()
  })

  it('sélectionne la dernière révision au plus tard à la date demandée, même en cas d’égalité ou de recul de l’horloge', () => {
    vi.useFakeTimers()
    const registry = new RevisionRegistry()
    vi.setSystemTime(new Date('2026-03-01T10:00:00.000Z'))
    const first = registry.record(data, output('a'), [])
    vi.setSystemTime(new Date('2026-03-01T10:00:01.000Z'))
    registry.record(data, output('b'), [])
    const tie = registry.record(data, output('c'), [])
    vi.setSystemTime(new Date('2026-03-01T10:00:00.500Z'))
    registry.record(data, output('d'), [])
    expect(registry.at('a', '2026-03-01T09:59:59.999Z')).toBeUndefined()
    expect(registry.at('a', first.at)?.value).toBe('a')
    expect(registry.at('a', '2026-03-01T11:00:00.999+01:00')?.value).toBe('d')
    expect(registry.at('a', tie.at)?.value).toBe('c')
    expect(registry.at('a', '2026-03-02T00:00:00Z')?.revision).toBe(3)
    expect(registry.latest('a')?.revision).toBe(4)
    expect(registry.at('a', 'invalide')).toBeUndefined()
    expect(registry.at('absente', tie.at)).toBeUndefined()
  })

  it('isole les résultats et les métadonnées des mutations sans enregistrer le code, les diagnostics ou la sortie standard', () => {
    const registry = new RevisionRegistry()
    const value = [{ prix: 10 }]
    const inputs = [{ cellId: 'a', revision: 1, source: 'source privée' }]
    const functions = [
      { name: 'ttc', signature: 'ttc(prix)', documentation: 'Ajouter la TVA.', body: 'code privé' },
    ]
    const result = { value, ms: 0, functions, stdout: 'texte privé', error: 'erreur privée' }
    const first = registry.record(report, result, inputs)
    value[0].prix = 90
    inputs[0].revision = 10
    functions[0].name = 'autre'
    first.name = 'mutation'
    first.inputs.length = 0
    first.functions[0].documentation = 'mutation'
    const read = registry.history('b')[0]
    const rows = read.value as { prix: number }[]
    rows[0].prix = 88
    expect(read.value).toEqual([{ prix: 10 }])
    expect(read.name).toBe('rapport')
    expect(read.inputs).toEqual([{ cellId: 'a', revision: 1 }])
    expect(read.functions).toEqual([
      { name: 'ttc', signature: 'ttc(prix)', documentation: 'Ajouter la TVA.' },
    ])
    expect(registry.latest('b')?.value).toEqual([{ prix: 10 }])
    expect(JSON.stringify(read)).not.toMatch(/privé|mutation|stdout|error|source|body/)
    expect(JSON.stringify(registry)).toBe('{}')
  })

  it('borne les descripteurs de fonctions et indique explicitement leur troncature', () => {
    const registry = new RevisionRegistry()
    const fn = { name: 'n'.repeat(200), signature: 's'.repeat(1000), documentation: 'd'.repeat(3000) }
    const item = registry.record(report, { ...output(null), functions: Array(70).fill(fn) }, [])
    expect(item.functionsTruncated).toBe(true)
    expect(item.functions).toHaveLength(64)
    expect(item.functions[0].name).toHaveLength(128)
    expect(item.functions[0].signature).toHaveLength(512)
    expect(item.functions[0].documentation).toHaveLength(1024)
    expect(item.value).toBeNull()
    expect(item.available).toBe(true)
  })
})

describe('Respecter le budget commun des sorties', () => {
  it('mesure le JSON en UTF-8 et évince par ordre d’arrivée, indépendamment des consultations ou de la cellule', () => {
    const registry = new RevisionRegistry(8)
    const first = registry.record(data, output('é'), [])
    expect(first.bytes).toBe(4)
    const second = registry.record(report, output(true), [{ cellId: 'a', revision: 1 }])
    expect(registry.latest('a')?.value).toBe('é')
    registry.record(data, output(0), [])
    expect(first.available).toBe(false)
    expect(first.value).toBeUndefined()
    expect(registry.get('a', 1)).toMatchObject({ available: false, reason: 'evicted', bytes: 4 })
    expect(registry.get('a', 1)).not.toHaveProperty('value')
    expect(second.available).toBe(true)
    expect(second.value).toBe(true)
    expect(second.inputs).toEqual([{ cellId: 'a', revision: 1 }])
    expect(registry.latest('a')?.value).toBe(0)
    registry.record(report, output(false), [])
    expect(second.available).toBe(false)
    expect(registry.latest('b')?.value).toBe(false)
  })

  it('conserve la trace d’une valeur trop volumineuse sans sacrifier les autres sorties ni réutiliser un résultat plus ancien', () => {
    const registry = new RevisionRegistry(4)
    registry.record(data, output(1), [])
    const large = registry.record(data, output('secret'), [])
    expect(large).toMatchObject({ revision: 2, available: false, reason: 'oversized', bytes: 8 })
    expect(registry.history('a').map((r) => r.available)).toEqual([false, true])
    expect(registry.get('a', 1)?.value).toBe(1)
    expect(registry.latest('a')?.value).toBeUndefined()
    expect(registry.at('a', large.at)?.revision).toBe(2)
    expect(JSON.stringify(registry.history('a'))).not.toContain('secret')
    expect(registry.record(data, output(2), []).revision).toBe(3)
  })

  it('fonctionne avec un budget de valeurs nul et rejette les limites incohérentes', () => {
    const registry = new RevisionRegistry(0)
    const row = registry.record(data, output([{ secret: 'confidentiel' }]), [])
    expect(row.available).toBe(false)
    expect(row.value).toBeUndefined()
    expect(row.summary).toBe('1 ligne')
    expect(JSON.stringify(row)).not.toMatch(/secret|confidentiel/)
    for (const limit of [-1, 0.5, NaN, Infinity]) expect(() => new RevisionRegistry(limit)).toThrow()
  })

  it('borne le nombre de métadonnées sans réutiliser les numéros après disparition complète d’une cellule', () => {
    const registry = new RevisionRegistry()
    const first = registry.record(data, output(1), [])
    for (let i = 0; i < 2000; i++) registry.record(report, output(i), [])
    expect(registry.get('a', 1)).toBeUndefined()
    expect(registry.history('a')).toEqual([])
    expect(first.available).toBe(false)
    expect(registry.record(data, output(2), []).revision).toBe(2)
    expect(registry.history('b')).toHaveLength(1999)
    expect(registry.latest('b')?.revision).toBe(2000)
  })

  it('borne également les métadonnées volumineuses quand aucune valeur n’est conservée', () => {
    const registry = new RevisionRegistry(0)
    const functions = Array(64).fill({ name: 'n', signature: 'n()', documentation: 'd'.repeat(1024) })
    for (let i = 0; i < 40; i++) registry.record(report, { ...output(0), functions }, [])
    expect(registry.get('b', 1)).toBeUndefined()
    expect(registry.latest('b')?.revision).toBe(40)
    expect(registry.history('b').length).toBeLessThan(32)
  })

  it('ne consomme aucun numéro et ne chasse aucune sortie si la demande est invalide', () => {
    const registry = new RevisionRegistry(1)
    registry.record(data, output(0), [])
    const circular: unknown[] = []
    circular.push(circular)
    for (const bad of [undefined, BigInt(1), NaN, circular, { x: Infinity }]) {
      expect(() => registry.record(data, output(bad), [])).toThrow(/JSON/)
    }
    expect(() => registry.record(data, output(1), [{ cellId: 'b', revision: 0 }])).toThrow()
    expect(() =>
      registry.record(data, output(1), Array(501).fill({ cellId: 'b', revision: 1 })),
    ).toThrow()
    expect(registry.latest('a')?.value).toBe(0)
    expect(registry.record(data, output(1), []).revision).toBe(2)
  })

  it('oublie l’historique, les compteurs et les valeurs des vues détenues après effacement explicite', () => {
    const registry = new RevisionRegistry(8)
    const view = registry.record(data, output(100), [])
    registry.record(report, output(true), [{ cellId: 'a', revision: 1 }])
    registry.clear()
    expect(view.value).toBeUndefined()
    expect(view.available).toBe(false)
    expect(registry.history('a')).toEqual([])
    expect(registry.latest('b')).toBeUndefined()
    expect(registry.history()).toEqual([])
    expect(registry.at('a', view.at)).toBeUndefined()
    expect(registry.record(data, output('secret'), [])).toMatchObject({
      revision: 1,
      available: true,
      value: 'secret',
    })
  })
})

describe('Publier une opération SQL et sa version de table', () => {
  const writer: Cell = {
    id: 'm',
    name: 'correction',
    type: 'sql',
    engine: 'duckdb',
    source: 'UPDATE ventes SET prix = 10 /* privé */',
    dependsOn: [data.id, report.id],
  }
  const first = [{ cellId: data.id, revision: 1 }]

  it('exige un nouveau calcul si la dernière révision était un aperçu de fichier', () => {
    const registry = new RevisionRegistry()
    registry.record({ ...data, delimited: 'csv' }, output([]), [])
    expect(() => registry.recordMutation(data, writer, output([]), first, 'DELETE')).toThrow(/aperçu/)
    expect(registry.history()).toHaveLength(1)
  })

  it('conserve les lectures historiques, la table précédente et le reçu du calcul au même instant', () => {
    vi.useFakeTimers()
    const registry = new RevisionRegistry()
    const old = registry.record(data, output([{ prix: 7 }]), [])
    registry.record(report, output(10), [])
    for (let i = 0; i < 3; i++) registry.record(data, output([{ prix: 8 }]), [])
    vi.advanceTimersByTime(10)
    const inputs = [{ cellId: data.id, revision: 4 }, { cellId: report.id, revision: 1 }, ...first]
    const runner = { id: 'analyse', version: 'a'.repeat(64) }
    const rows = [{ prix: 10 }]
    const change = registry.recordMutation(data, writer, output(rows), inputs, 'UPDATE', { runner })
    rows[0].prix = 99
    const expected = {
      tableId: data.id,
      tableName: data.name,
      previousRevision: 4,
      revision: 5,
      rows: 1,
      writerId: writer.id,
      writerName: writer.name,
      writerRevision: 1,
      operation: 'UPDATE',
    }
    expect(change.target).toMatchObject({
      cellId: data.id,
      revision: 5,
      engine: 'duckdb',
      value: [{ prix: 10 }],
      tabular: true,
      inputs,
      runner,
      mutation: expected,
    })
    expect(change.writer).toMatchObject({
      cellId: writer.id,
      revision: 1,
      at: change.target.at,
      inputs,
      runner,
      value: { table: data.name, operation: 'UPDATE', previousRevision: 4, revision: 5, rows: 1 },
      summary: 'UPDATE sur ventes v5',
      mutation: expected,
    })
    expect(change.writer.tabular).toBeUndefined()
    expect(JSON.stringify(registry.history())).not.toMatch(/privé|SET prix/)
    expect(registry.at(data.id, old.at)?.value).toEqual([{ prix: 8 }])
    expect(registry.at(data.id, change.target.at)?.value).toEqual([{ prix: 10 }])
    expect(registry.get(data.id, 4)?.value).toEqual([{ prix: 8 }])
    const next = registry.recordMutation(
      data,
      writer,
      output([]),
      [{ cellId: data.id, revision: 5 }],
      'DELETE',
    )
    expect(next.target).toMatchObject({ revision: 6, tabular: true, value: [] })
    expect(next.writer.mutation).toMatchObject({ writerRevision: 2, rows: 0, operation: 'DELETE' })
  })

  it('refuse un conflit, une cible liée ou un résultat invalide sans toucher au registre', () => {
    const registry = new RevisionRegistry()
    registry.record(data, output([{ prix: 7 }]), [])
    const write = (value: unknown, inputs = first, target = data) =>
      registry.recordMutation(target, writer, output(value), inputs, 'UPDATE')
    expect(() => write([], [])).toThrow(/version/)
    expect(() => write([], [{ cellId: data.id, revision: 2 }])).toThrow(/version/)
    expect(() => write([], first, { ...data, delimited: 'csv' })).toThrow(/fichier/)
    expect(() => write([], first, { ...data, type: 'parameter' })).toThrow(/table/)
    expect(() =>
      registry.recordMutation(data, { ...writer, dependsOn: [] }, output([]), first, 'DELETE'),
    ).toThrow(/entrées/)
    expect(() => write([], first, writer)).toThrow(/distincte/)
    for (const bad of [null, [0], [null], [[]], [{ prix: Infinity }]]) expect(() => write(bad)).toThrow()
    expect(registry.history()).toHaveLength(1)
    write([{ prix: 9 }])
    expect(() => write([])).toThrow(/version/)
    expect(registry.latest(data.id)).toMatchObject({ revision: 2, value: [{ prix: 9 }] })
    expect(registry.latest(writer.id)?.revision).toBe(1)
  })

  it('conserve uniquement les noms et types des colonnes de la table devenue vide', () => {
    const registry = new RevisionRegistry()
    registry.record(data, output([{ prix: 7 }]), [])
    const emptySchema = [{ name: 'prix', type: 'BIGINT' as const, value: 'privé' }]
    const empty = registry.recordMutation(data, writer, { ...output([]), emptySchema }, first, 'DELETE')
    emptySchema[0].name = 'autre'
    expect(registry.latest(data.id)?.emptySchema).toEqual([{ name: 'prix', type: 'BIGINT' }])
    expect(empty.writer.emptySchema).toBeUndefined()
    const filled = registry.recordMutation(
      data,
      writer,
      { ...output([{ prix: 1 }]), emptySchema },
      [{ cellId: data.id, revision: 2 }],
      'INSERT',
    )
    expect(filled.target.emptySchema).toBeUndefined()
  })

  it('valide le reçu et son coût avant de publier la table ou d’évincer une version', () => {
    const registry = new RevisionRegistry(128)
    const old = registry.record(data, output([{ prix: 7 }]), [])
    const generation = registry.generation
    expect(() =>
      registry.recordMutation(data, { ...writer, id: '' }, output([]), first, 'DELETE'),
    ).toThrow(/Identifiant/)
    // Chacun des deux objets tient seul dans le registre.
    expect(() =>
      registry.recordMutation(data, writer, output([{ note: 'x'.repeat(90) }]), first, 'INSERT'),
    ).toThrow(/budget/)
    expect(registry.generation).toBe(generation)
    expect(old.available).toBe(true)
    expect(registry.history()).toHaveLength(1)
    const next = registry.recordMutation(
      data,
      writer,
      output([{ note: 'x'.repeat(30) }]),
      first,
      'INSERT',
    )
    expect(next.target).toMatchObject({ revision: 2, available: true })
    expect(next.writer).toMatchObject({ revision: 1, available: true })
    expect(old.available).toBe(false)
    expect(registry.get(data.id, 1)?.reason).toBe('evicted')
    expect(registry.get(data.id, 2)?.mutation?.previousRevision).toBe(1)
  })
})

it('rattache les appels à leur version sans copier les valeurs des arguments', () => {
  const registry = new RevisionRegistry()
  const fn = {
    name: 'prix',
    signature: 'prix(n: int) -> int',
    documentation: '',
    params: ['int'],
    returns: 'int',
  }
  registry.record(report, { ...output(null), functions: [fn] }, [])
  registry.record(report, { ...output(null), functions: [fn] }, [])
  const caller: Cell = {
    id: 'caller',
    type: 'typescript',
    source: 'tarif(5)',
    name: 'total',
    dependsOn: ['b'],
    bindings: [{ cellId: 'b', name: 'prix', alias: 'tarif' }],
  }
  const call = { alias: 'tarif', count: 1, arguments: ['number' as const], result: 'number' as const }
  const record = () =>
    registry.record(caller, { ...output(20), calls: [call] }, [{ cellId: 'b', revision: 1 }])
  expect(record().calls).toEqual([{ ...call, name: 'prix', cellId: 'b', revision: 1 }])
  fn.params[0] = 'modifié'
  expect(registry.latest('b')?.functions[0].params).toEqual(['int'])
  expect(() => registry.record(caller, { ...output(20), calls: [call] }, [])).toThrow(/Version/)
  call.alias = 'absent'
  expect(record).toThrow(/appels/)
  expect(registry.latest('caller')?.calls?.[0].alias).toBe('tarif')
})
