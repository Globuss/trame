import { afterEach, describe, expect, it, vi } from 'vitest'
import { RevisionRegistry, type Cell } from './index'

const data: Cell = { id: 'a', name: 'ventes', type: 'data', source: 'données privées', dependsOn: [] }
const report: Cell = { id: 'b', name: 'rapport', type: 'python', source: 'code privé', dependsOn: ['a'] }
const output = (value: unknown) => ({ value, ms: 2.5 })

afterEach(() => vi.useRealTimers())

describe('Conserver la provenance des calculs', () => {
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
