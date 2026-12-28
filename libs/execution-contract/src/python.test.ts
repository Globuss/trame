import { describe, expect, it } from 'vitest'
import { isPythonManifest } from './python'

describe('Types publiés par Python', () => {
  const legacy = {
    name: 'total',
    signature: 'total(prix: int, quantite: int = 1) -> int',
    documentation: '',
  }
  const typed = { ...legacy, params: ['int', 'int'], returns: 'int' }

  it('accepte les anciens profils et les annotations partielles, même au-delà de 16 paramètres', () => {
    expect(isPythonManifest([legacy])).toBe(true)
    expect(isPythonManifest([typed])).toBe(true)
    const names = Array.from({ length: 20 }, (_, i) => 'x' + i)
    expect(
      isPythonManifest([
        {
          ...legacy,
          signature: 'total(' + names.join(', ') + ') -> tuple[int, ...] | None',
          params: names.map(() => 'unknown'),
          returns: 'tuple[int, ...] | None',
        },
      ]),
    ).toBe(true)
  })

  it('refuse les champs incomplets, les valeurs par défaut et les types absents de la signature', () => {
    for (const types of [
      { params: ['int', 'int'] },
      { returns: 'int' },
      { params: ['unknown', 'unknown'], returns: 'unknown' },
      { params: ['int', 'int = 1'], returns: 'int' },
      { params: ['int', 'float'], returns: 'int' },
      { params: ['int', 1], returns: 'int' },
      { params: 'int', returns: 'int' },
      { params: ['int'], returns: null },
      { params: ['int'], returns: 'str' },
      { params: Array(513).fill('unknown'), returns: 'int' },
      { params: ['int'.repeat(200)], returns: 'int' },
      { params: ['int'], returns: 'int', source: '' },
      { signature: 'total(x: int = 1)', params: ['int = 1'], returns: 'unknown' },
      { signature: 'total(x: appel())', params: ['appel()'], returns: 'unknown' },
    ])
      expect(isPythonManifest([{ ...legacy, ...types }])).toBe(false)
  })
})
