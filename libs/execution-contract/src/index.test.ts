import { describe, expect, it } from 'vitest'
import {
  cellLanguages,
  isDuckDbResult,
  isKernelLanguage,
  isPythonManifest,
  isRustManifest,
  kernelLanguages,
  readPythonManifest,
  supportsBrowser,
} from './index'

describe('Moteurs de calcul', () => {
  it('distingue un petit résultat complet d’un aperçu DuckDB borné et signalé', () => {
    expect(isDuckDbResult([], undefined)).toBe(true)
    expect(isDuckDbResult(Array(10_000).fill({ n: 1 }), undefined)).toBe(true)
    expect(isDuckDbResult(Array(10_001).fill({ n: 1 }), undefined)).toBe(false)
    expect(isDuckDbResult(Array(50).fill({ n: 1 }), true)).toBe(true)
    for (const value of [[], [null], [[]], [3], Array(51).fill({ n: 1 })])
      expect(isDuckDbResult(value, true)).toBe(false)
    expect(isDuckDbResult([{}], 'true')).toBe(false)
  })

  it('distingue les types de cellules des moteurs SQL et de la cible d’exécution', () => {
    expect(cellLanguages).toContain('rust')
    expect(cellLanguages).not.toContain('duckdb')
    expect(isKernelLanguage('duckdb')).toBe(true)
    expect(kernelLanguages.filter(supportsBrowser)).toEqual([
      'python',
      'sql',
      'javascript',
      'typescript',
      'duckdb',
    ])
    expect(supportsBrowser('rust')).toBe(false)
    expect(cellLanguages).toContain('r')
    expect(isKernelLanguage('r')).toBe(true)
    expect(supportsBrowser('r')).toBe(false)
  })

  it('refuse les identifiants non déclarés sans convertir les valeurs', () => {
    for (const value of ['constructor', '__proto__', ['rust'], null, 'Rust', 'rust:latest']) {
      expect(isKernelLanguage(value)).toBe(false)
    }
  })
})

describe('Interfaces Python', () => {
  const fn = { name: 'total', signature: 'total(prix: int) -> int', documentation: 'En euros' }
  it('filtre les mots réservés du producteur avant de publier des signatures utilisables en JS', () => {
    const raw = [fn, { ...fn, name: 'parseInt', signature: 'parseInt(x)' }]
    expect(readPythonManifest(raw)).toEqual([fn])
    expect(isPythonManifest(raw)).toBe(false)
    expect(isPythonManifest([fn])).toBe(true)
  })

  it('refuse les champs inattendus, doublons, signatures incohérentes et dépassements', () => {
    for (const patch of [
      { source: 'source' },
      { signature: 'autre(prix)' },
      { signature: 'total(' + 'x'.repeat(506) + ')' },
      { documentation: 'x'.repeat(513) },
      { name: '__proto__', signature: '__proto__()' },
    ])
      expect(readPythonManifest([{ ...fn, ...patch }])).toBeUndefined()
    expect(isPythonManifest([fn, fn])).toBe(false)
    const list = Array.from({ length: 64 }, (_, i) => ({
      name: 'f' + i,
      signature: 'f' + i + '()',
      documentation: '',
    }))
    expect(isPythonManifest(list)).toBe(true)
    expect(isPythonManifest([...list, fn])).toBe(false)
  })
})

describe('Interfaces Rust', () => {
  const fn = {
    name: 'total',
    signature: 'total(x: &[f64]) -> f64',
    documentation: 'Total des ventes',
    params: ['&[f64]'],
    returns: 'f64',
  }
  it('accepte les scalaires et tranches autorisés uniquement', () => {
    expect(isRustManifest([fn])).toBe(true)
    for (const patch of [
      { name: 'then' },
      { name: 'constructor' },
      { name: '__proto__' },
      { params: ['Vec<f64>'] },
      { params: Array(17).fill('u32') },
      { returns: '&[f64]' },
      { source: 'source' },
      { documentation: 'x'.repeat(1025) },
    ])
      expect(isRustManifest([{ ...fn, ...patch }])).toBe(false)
    expect(isRustManifest([fn, fn])).toBe(false)
  })
})
