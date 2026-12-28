import { describe, expect, it } from 'vitest'
import { cellLanguages, isKernelLanguage, kernelLanguages, supportsBrowser } from './index'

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
