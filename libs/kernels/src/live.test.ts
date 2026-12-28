import { loadPyodide } from 'pyodide'
import { describe, expect, it, vi } from 'vitest'
import { KernelSession, groupBindings, livePythonBindings, type FunctionBinding } from './index'
import type { KernelRequest, KernelResponse } from './protocol'
import * as python from './python'

const binding: FunctionBinding = {
  alias: 'calcul',
  name: 'produit',
  language: 'python',
  publication: crypto.randomUUID(),
  cellId: 'tarif',
  revision: 1,
  source: 'raise RuntimeError("Ne jamais rejouer")',
}

describe('Liaisons dans la session Python du navigateur', () => {
  it('borne les liaisons, retire le code et refuse les publications absentes ou incohérentes', () => {
    expect(livePythonBindings([binding], {})).toEqual([
      { alias: 'calcul', name: 'produit', publication: binding.publication },
    ])
    for (const publication of [undefined, 'invalide']) {
      expect(() => livePythonBindings([{ ...binding, publication }], {})).toThrow(/Relancez/)
    }
    expect(() => livePythonBindings(Array(65).fill(binding), {})).toThrow(/64/)
    expect(() => livePythonBindings([binding], { calcul: 1 })).toThrow(/nom/)
    const other = { ...binding, alias: 'autre', publication: crypto.randomUUID() }
    expect(() => livePythonBindings([binding, other], {})).toThrow(/Versions/)
    expect(() => groupBindings([binding], {})).toThrow(/interactive/)
  })

  it('appelle le kernel existant depuis deux contextes distincts et révoque les anciens liens', async () => {
    const runtime = await loadPyodide({ jsglobals: Object.create(null) })
    const loader = vi.spyOn(python, 'loadLocalPython').mockResolvedValue(runtime)
    // Seuls le transport Worker et le chargement du binaire dépendent du navigateur.
    // Le gestionnaire de messages, les trois moteurs et le pont sont ceux de production.
    let workers = 0
    class LocalWorker {
      onmessage?: (event: { data: KernelResponse }) => void
      constructor() {
        workers++
      }
      postMessage(data: KernelRequest) {
        host.postMessage = (reply) => this.onmessage?.({ data: reply })
        host.onmessage({ data })
      }
      terminate() {}
    }
    const host = {} as {
      onmessage(event: { data: KernelRequest }): void
      postMessage(reply: KernelResponse): void
    }
    const session = new KernelSession()
    try {
      vi.stubGlobal('Worker', LocalWorker)
      vi.stubGlobal('self', host)
      await import('./kernel.worker')
      const run = (code: string) => session.run('python', code, {}, true)
      await run('import math\ncoefficient = 3\nhistorique = []\ndef carre(n): return math.pow(n, 2)')
      const source = [
        'def produit(n: int) -> float:',
        '    print("privé")',
        '    historique.append(n)',
        '    return carre(n) * coefficient',
      ].join('\n')
      const first = await run(source)
      expect(first.publication).toBeDefined()
      expect(first.functions?.[0]).toMatchObject({
        name: 'produit',
        signature: 'produit(n: int) -> float',
        params: ['int'],
        returns: 'float',
      })
      const links = [{ ...binding, publication: first.publication }]
      const script = (code: string) => session.run('javascript', code, {}, true, links)
      expect(await script('var copie = calcul; var x = 1; calcul(2)')).toEqual({
        stdout: '',
        value: 12,
        calls: [{ alias: 'calcul', arguments: ['number'], result: 'number', count: 1 }],
      })
      await run('coefficient = 5')
      const ts = 'const n: number = 3; [typeof x, calcul(n)]'
      expect((await session.run('typescript', ts, {}, true, links)).value).toEqual(['undefined', 45])
      expect((await run('historique')).value).toEqual([2, 3])
      await expect(session.run('javascript', 'copie(4)', {}, true)).rejects.toThrow(/expiré/)
      expect((await script('calcul(1)')).value).toBe(5)
      expect((await session.run('typescript', 'n', {}, true)).value).toBe(3)
      const second = await run(source)
      expect(second.publication).not.toBe(first.publication)
      await expect(script('calcul(1)')).rejects.toThrow(/remplacée/)
      await expect(run('raise ValueError("arrêt")')).rejects.toThrow(/arrêt/)
      await expect(script('calcul(1)')).rejects.toThrow(/Relancez/)
      expect((await run('"coefficient" in globals()')).value).toBe(false)
      expect(workers).toBe(1)
      expect(loader).toHaveBeenCalledTimes(1)
    } finally {
      session.dispose()
      loader.mockRestore()
      vi.unstubAllGlobals()
    }
  }, 30_000)
})
