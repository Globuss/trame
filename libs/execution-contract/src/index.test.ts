import { describe, expect, it } from 'vitest'
import {
  cellLanguages,
  isKernelLanguage,
  isRustManifest,
  kernelLanguages,
  supportsBrowser,
} from './index'

describe('Moteurs de calcul', () => {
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
