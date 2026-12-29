import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { formatSource } from './source'
import { canFormat, type FormatRequest } from './contract'

describe('Mise en forme locale', () => {
  it('reconnaît les types de cellules et ignore les vues sans éditeur de code', () => {
    expect(canFormat('sql')).toBe(true)
    expect(canFormat('markdown')).toBe(false)
    expect(canFormat('chart')).toBe(false)
    expect(canFormat('parameter')).toBe(false)
    expect(canFormat('r')).toBe(false)
  })

  it.each([
    [
      'javascript',
      'function prix(a,b){return a*b}\nprix(3,4)',
      'function prix(a, b) {\n  return a * b\n}\nprix(3, 4)',
    ],
    ['typescript', 'const x:number=2;\nrust.total(x,3)', 'const x: number = 2\nrust.total(x, 3)'],
    [
      'data',
      '[{"id":12345678901234567894,"nom":"deux  mots"}]',
      '[\n  {\n    "id": 12345678901234567894,\n    "nom": "deux  mots"\n  }\n]',
    ],
  ] as const)('indente et stabilise %s', async (type, source, expected) => {
    expect(await formatSource({ type, source })).toEqual({ source: expected })
    expect(await formatSource({ type, source: expected })).toEqual({ source: expected })
  })

  it('formate les fonctions Python et conserve la dernière expression', async () => {
    const ruff = await import('@wasm-fmt/ruff_fmt/web')
    await ruff.default(await readFile(new URL(import.meta.resolve('@wasm-fmt/ruff_fmt/wasm'))))
    const source = 'def cout(a,b):\n  return a*b\ncout(3,4)'
    expect(await formatSource({ type: 'python', source })).toEqual({
      source: 'def cout(a, b):\n    return a * b\n\n\ncout(3, 4)',
    })
  })

  it('préserve la version et le dialecte de la cellule SQL', async () => {
    const source = 'SELECT [id] FROM [data]@v2'
    expect(await formatSource({ type: 'sql', source })).toEqual({
      source: 'SELECT\n  [id]\nFROM\n  [data]@v2',
    })
  })

  it('explique quoi vérifier quand une version manque sans citer la requête', async () => {
    expect(await formatSource({ type: 'sql', source: 'SELECT * FROM ventes@v' })).toEqual({
      error: 'Vérifiez les versions des tables avant de formater la requête.',
    })
  })

  it('refuse un tableau qui dépasserait 2 Mio après indentation sans le tronquer', async () => {
    const source = JSON.stringify(Array.from({ length: 18000 }, () => ({ id: 'a'.repeat(100) })))
    expect(source.length).toBeLessThan(2 * 1024 * 1024)
    expect(await formatSource({ type: 'data', source })).toEqual({
      error: expect.stringContaining('2 Mio'),
    })
  })

  it.each([
    { type: 'typescript', source: 'const secret =' },
    { type: 'data', source: '[{"secret": true,}]' },
    { type: 'sql', source: "SELECT 'secret" },
  ] satisfies FormatRequest[])(
    'ne transmet aucun extrait en cas d’erreur dans $type',
    async (request) => {
      const result = await formatSource(request)
      expect(result).toHaveProperty('error')
      expect(JSON.stringify(result)).not.toContain('secret')
    },
  )
})
