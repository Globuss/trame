import { afterEach, expect, it, vi } from 'vitest'
import { MAX_LAKE_FILE } from '@trame/execution-contract'
import { lake } from './storage'

const key = 'local/cell'
const table = { version: 1, versions: [1], total: 2, columns: ['a'], rows: [{ a: 1 }, { a: 2 }] }
const csv = new File(['a\n1\n2\n'], 'nom-prive.csv')
function setup() {
  const values = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    setItem: (k: string, v: string) => values.set(k, v),
    getItem: (k: string) => values.get(k),
    removeItem: (k: string) => values.delete(k),
  })
  const send = vi.fn<typeof fetch>(async () => Response.json(table))
  vi.stubGlobal('fetch', send)
  return { values, send }
}
afterEach(() => vi.unstubAllGlobals())

it('lie une référence privée au carnet, envoie le contenu sans son nom, et ne conserve aucune ligne', async () => {
  const { values, send } = setup()
  const readFile = vi.spyOn(csv, 'arrayBuffer')
  expect(await lake.create(key, csv, 'csv')).toEqual(table)
  expect(readFile).not.toHaveBeenCalled()
  const id = [...values.values()][0]
  expect(id).toMatch(/^[a-f0-9-]{36}$/)
  expect(lake.has(key)).toBe(true)
  expect(lake.has('autre/cell')).toBe(false)
  const [url, opts] = send.mock.calls[0]
  expect(url).toBe('/api/lake')
  const bytes = await (opts!.body as Blob).arrayBuffer()
  const end = 4 + new DataView(bytes).getUint32(0)
  expect(JSON.parse(new TextDecoder().decode(bytes.slice(4, end)))).toEqual({
    id,
    action: 'import',
    format: 'csv',
  })
  expect(new TextDecoder().decode(bytes.slice(end))).toBe('a\n1\n2\n')
  await expect(lake.create(key, csv, 'csv')).rejects.toThrow()
  expect(send).toHaveBeenCalledOnce()
  send.mockResolvedValueOnce(Response.json({ removed: true }))
  await lake.remove(key)
  expect(values.size).toBe(0)
  await expect(lake.read(key)).rejects.toThrow()
})

it('annule une liaison refusée et préserve la clé si la réponse a été perdue', async () => {
  const { send } = setup()
  await expect(lake.create(key, { size: MAX_LAKE_FILE + 1 } as File, 'csv')).rejects.toThrow()
  expect(send).not.toHaveBeenCalled()
  send.mockResolvedValueOnce(Response.json({ message: 'refus' }, { status: 400 }))
  await expect(lake.create(key, csv, 'csv')).rejects.toThrow('refus')
  expect(lake.has(key)).toBe(false)
  send.mockRejectedValueOnce(new Error('hors connexion'))
  await expect(lake.create(key, csv, 'csv')).rejects.toThrow('Connexion')
  expect(lake.has(key)).toBe(true)
  expect(await lake.read(key)).toEqual(table)
  send.mockRejectedValueOnce(new Error('hors connexion'))
  await expect(lake.remove(key)).rejects.toThrow()
  expect(lake.has(key)).toBe(true)
})
