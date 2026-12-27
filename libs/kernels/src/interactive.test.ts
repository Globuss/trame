import { createRequire } from 'node:module'
import { loadPyodide } from 'pyodide'
import { describe, expect, it, vi } from 'vitest'
import { KernelSession } from './index'
import { createSandbox, runJavaScript } from './javascript'
import { runPython } from './python'
import { createDatabase, runSql } from './sql'

const wasm = createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm.wasm')

describe('Mode interactif', () => {
  it('conserve les fonctions Python et restaure le contexte après chaque injection', async () => {
    const py = await loadPyodide({ jsglobals: Object.create(null) })
    const run = (source: string, inputs = {}) => runPython(source, inputs, py, true)
    await run('seuil = 10\ndef calcul(n):\n    return n + seuil')
    const first = await run('print(seuil)\ntotal = calcul(montant)\ntotal', { seuil: 2, montant: 3 })
    expect(first).toEqual({ value: 5, stdout: '2\n' })
    expect(await run('[calcul(total), "montant" in globals()]')).toEqual({
      value: [15, false],
      stdout: '',
    })
    expect((await run('calcul(montant)', { montant: 1 })).value).toBe(11)
    expect((await runPython('"total" in globals()', {}, py)).value).toBe(false)
    expect((await run('"calcul" in globals()')).value).toBe(false)
  }, 30_000)

  it.each(['javascript', 'typescript'] as const)(
    'conserve les variables %s et retire les entrées périmées',
    async (language) => {
      const vm = await createSandbox()
      const run = (source: string, inputs = {}) => runJavaScript(source, inputs, language, vm)
      try {
        await run(language === 'javascript' ? 'var seuil = 10' : 'var seuil: number = 10')
        const first = await run('console.log(seuil); var total = seuil + montant; total', {
          seuil: 2,
          montant: 3,
        })
        expect(first).toEqual({ value: 5, stdout: '2\n' })
        expect(await run('[total + seuil, typeof montant]')).toEqual({
          value: [15, 'undefined'],
          stdout: '',
        })
        expect((await run('montant', { montant: 8 })).value).toBe(8)
        await run('const fixe = 42')
        await expect(run('fixe', { fixe: 3 })).rejects.toThrow(/masquée/)
        expect((await run('fixe')).value).toBe(42)
        expect((await runJavaScript('typeof total', {}, language)).value).toBe('undefined')
      } finally {
        vm.dispose()
      }
    },
  )

  it('conserve les tables SQLite créées à la main et retire les tables injectées', async () => {
    const db = await createDatabase(wasm)
    const run = (source: string, inputs = {}) => runSql(source, inputs, wasm, db)
    try {
      await run('CREATE TABLE ventes AS SELECT 10 AS prix')
      expect((await run('SELECT * FROM ventes', { ventes: [{ prix: 3 }] })).value).toEqual([{ prix: 3 }])
      expect((await run('SELECT * FROM ventes')).value).toEqual([{ prix: 10 }])
      await run('CREATE TABLE archive AS SELECT * FROM seuil', { seuil: [{ valeur: 5 }] })
      await expect(run('SELECT * FROM seuil')).rejects.toThrow(/no such table/)
      expect((await run('SELECT * FROM archive')).value).toEqual([{ valeur: 5 }])
      expect((await run('SELECT * FROM seuil', { seuil: [{ valeur: 8 }] })).value).toEqual([
        { valeur: 8 },
      ])
      await run('BEGIN; INSERT INTO archive VALUES (6); COMMIT')
      await expect(
        run('BEGIN; INSERT INTO archive SELECT * FROM seuil', { seuil: [{ valeur: 9 }] }),
      ).rejects.toThrow(/COMMIT ou ROLLBACK/)
      await expect(run('SELECT * FROM seuil')).rejects.toThrow(/no such table/)
      expect((await run('SELECT * FROM archive ORDER BY valeur')).value).toEqual([
        { valeur: 5 },
        { valeur: 6 },
      ])
      await expect(runSql('SELECT * FROM archive', {}, wasm)).rejects.toThrow(/no such table/)
    } finally {
      db.close()
    }
  })

  it('partage le worker par langage et le détruit après une erreur ou un changement de mode', async () => {
    const terminated: number[] = []
    let count = 0
    vi.stubGlobal(
      'Worker',
      class {
        id = ++count
        onmessage?: (event: { data: unknown }) => void
        postMessage({ source }: { source: string }) {
          this.onmessage?.({
            data: source === 'erreur' ? { error: 'Erreur' } : { result: { value: this.id, stdout: '' } },
          })
        }
        terminate() {
          terminated.push(this.id)
        }
      },
    )
    const session = new KernelSession()
    try {
      expect((await session.run('python', '', {}, true)).value).toBe(1)
      expect((await session.run('sql', '', {}, true)).value).toBe(2)
      expect((await session.run('python', '', {}, true)).value).toBe(1)
      await expect(session.run('python', 'erreur', {}, true)).rejects.toThrow(/réinitialisé/)
      expect(terminated).toEqual([1])
      expect((await session.run('python', '', {}, true)).value).toBe(3)
      expect((await session.run('sql', '', {})).value).toBe(4)
      expect(terminated).toEqual([1, 2, 3, 4])
      expect((await session.run('sql', '', {}, true)).value).toBe(5)
      session.dispose()
      expect(terminated).toEqual([1, 2, 3, 4, 5])
    } finally {
      session.dispose()
      vi.unstubAllGlobals()
    }
  })
})
