import { createRequire } from 'node:module'
import { loadPyodide } from 'pyodide'
import { describe, expect, it, vi } from 'vitest'
import { KernelSession } from './index'
import { runJavaScript } from './javascript'
import { runPython } from './python'
import { runSql } from './sql'
import { MAX_LOG, MAX_RESULT, validateResult } from './protocol'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')
const ventes = [
  { prix: 6, ville: 'Séoul' },
  { prix: 7, ville: 'Lyon' },
]

describe('Moteurs WebAssembly locaux', () => {
  it('chaîne SQL, Python et TypeScript avec les mêmes données JSON', async () => {
    const query = await runSql('SELECT * FROM ventes WHERE prix > 6', { ventes }, wasm)
    expect(query.value).toEqual([ventes[1]])
    const py = await loadPyodide({ jsglobals: Object.create(null) })
    const python = await runPython(
      'print(lignes[0]["ville"])\n[ligne["prix"] * 2 for ligne in lignes]',
      {
        lignes: query.value,
      },
      py,
    )
    expect(python).toEqual({ value: [14], stdout: 'Lyon\n' })
    const js = await runJavaScript(
      'const total: number = prix[0]; console.log(total); ({ total })',
      { prix: python.value },
      'typescript',
    )
    expect(js).toEqual({ value: { total: 14 }, stdout: '14\n' })
    await expect(runPython('lignes', {}, py)).rejects.toThrow(/NameError/)
    await expect(runPython('from js import fetch', {}, py)).rejects.toThrow(/ImportError/)
  }, 30_000)

  it('ne rend disponibles en JavaScript ni les API du navigateur, ni les variables précédentes', async () => {
    const result = await runJavaScript(
      'const a = 1; [typeof fetch, typeof window, typeof process, typeof self]',
      {},
      'javascript',
    )
    expect(result.value).toEqual(['undefined', 'undefined', 'undefined', 'undefined'])
    await expect(runJavaScript('a', {}, 'javascript')).rejects.toThrow(/a/)
    await expect(runJavaScript('NaN', {}, 'javascript')).rejects.toThrow(/JSON/)
    await expect(runJavaScript('const a: = 3', {}, 'typescript')).rejects.toThrow(/ligne 1/)
  })

  it('préserve les chaînes, les noms de colonnes atypiques et les clés absentes', async () => {
    const input = {
      commandes: [
        { 'a"b': "l'été", active: true },
        { 'a"b': '0023', autre: { ville: 'Lille' } },
      ],
    }
    const result = await runSql('SELECT 1; SELECT * FROM commandes;', input, wasm)
    expect(result.value).toEqual([
      { 'a"b': "l'été", active: 1, autre: null },
      { 'a"b': '0023', active: null, autre: '{"ville":"Lille"}' },
    ])
    await expect(runSql('SELECT * FROM commandes', {}, wasm)).rejects.toThrow(/no such table/)
    await expect(runSql('SELECT 1 AS x, 2 AS x', {}, wasm)).rejects.toThrow(/même nom/)
  })

  it('retourne un tableau vide si la dernière sélection ne renvoie aucune ligne', async () => {
    const result = await runSql('SELECT 1; SELECT * FROM vide;', { vide: [] }, wasm)
    expect(result.value).toEqual([])
  })
})

describe('Cycle de vie de KernelSession', () => {
  it('réserve la demande d’aperçu aux lectures DuckDB autorisées', async () => {
    const requests: unknown[] = []
    vi.stubGlobal(
      'Worker',
      class {
        onmessage?: (event: { data: unknown }) => void
        postMessage(request: unknown) {
          requests.push(request)
          this.onmessage?.({ data: { result: { value: [], stdout: '' } } })
        }
        terminate() {}
      },
    )
    try {
      const session = new KernelSession()
      await session.run('duckdb', 'SELECT 1', {}, false, undefined, {}, true)
      await session.run('duckdb', 'SELECT 1', {})
      await session.run('sql', 'SELECT 1', {}, false, undefined, undefined, true)
      expect(requests[0]).toHaveProperty('allowPreview', true)
      expect(requests[1]).not.toHaveProperty('allowPreview')
      expect(requests[2]).not.toHaveProperty('allowPreview')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('refuse Rust avant de copier les données ou de créer un worker navigateur', async () => {
    const session = new KernelSession()
    const toJSON = vi.fn()
    for (const interactive of [false, true]) {
      await expect(session.run('rust', '42', { data: { toJSON } }, interactive)).rejects.toThrow(
        /Podman/,
      )
    }
    expect(toJSON).not.toHaveBeenCalled()
  })

  it('interrompt les workers à la demande et au-delà du délai', async () => {
    const terminate = vi.fn()
    vi.useFakeTimers()
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        postMessage() {}
      },
    )
    try {
      const session = new KernelSession()
      const first = session.run('python', '', {})
      const close = new AbortController()
      const detail = session.run('duckdb', 'SELECT 1', {}, false, undefined, {}, false, close.signal)
      close.abort()
      await expect(detail).rejects.toThrow(/annulée/)
      expect(terminate).toHaveBeenCalledTimes(1)
      session.dispose()
      await expect(first).rejects.toThrow(/annulée/)
      const second = session.run('sql', '', {})
      vi.advanceTimersByTime(30_000)
      await expect(second).rejects.toThrow(/30 s/)
      expect(terminate).toHaveBeenCalledTimes(3)
    } finally {
      vi.unstubAllGlobals()
      vi.useRealTimers()
    }
  })

  it('applique les plafonds en octets UTF-8', () => {
    expect(() => validateResult({ value: 'à'.repeat(MAX_RESULT / 2), stdout: '' })).toThrow(/2 Mio/)
    expect(() => validateResult({ value: null, stdout: 'é'.repeat(MAX_LOG) })).toThrow(/64 Kio/)
  })

  it('refuse les dépendances trop volumineuses avant de créer le worker', async () => {
    const text = 'à'.repeat(1024 * 1024)
    await expect(
      new KernelSession().run('python', '', { a: text, b: text, c: text, d: text }),
    ).rejects.toThrow(/8 Mio/)
  })
})
