import { loadPyodide, type PyodideAPI } from 'pyodide'
import { beforeAll, describe, expect, it } from 'vitest'
import { KernelSession, type FunctionBinding } from './index'
import { createSandbox, runJavaScript } from './javascript'
import { runPython } from './python'
import { createPythonBridge } from './python-bridge'
import { groupBindings } from './protocol'

const source = `def total(prix: int, quantite: int = 1) -> int:
    """Prix total."""
    return prix * quantite
`
const binding = {
  language: 'python' as const,
  revision: 1,
  source,
  cellId: 'prix',
  name: 'total',
  alias: 'total',
}
let py: PyodideAPI
let consumer: PyodideAPI
beforeAll(async () => {
  py = await loadPyodide({ jsglobals: Object.create(null) })
  consumer = await loadPyodide({ jsglobals: Object.create(null) })
}, 30_000)

async function consume(
  code: string,
  bindings: FunctionBinding[] = [binding],
  language: 'typescript' | 'javascript' = 'typescript',
) {
  const inputs = { quantite: 4 }
  const bridge = createPythonBridge(consumer, groupBindings(bindings, inputs))
  try {
    return await runJavaScript(code, inputs, language, undefined, bridge)
  } finally {
    bridge.dispose()
  }
}

describe('Interopérabilité Python vers QuickJS', () => {
  it('publie une définition seule et ne lie pas une variable globale entre deux appels', async () => {
    const first = await runPython(source, {}, py, true)
    expect(first.value).toBeNull()
    expect(first.functions?.map((item) => item.name)).toEqual(['total'])
    expect((await consume('total(150, 4)')).value).toBe(600)
    expect((await runPython('total(2)', {}, py, true)).functions).toBeUndefined()
    expect((await runPython(source + 'total = 4', {}, py)).functions).toBeUndefined()
  })

  it('décrit la fonction et transmet des appels TypeScript synchrones sans rejouer le module', async () => {
    const producer = 'print("une fois")\n' + source + 'total(9)\n'
    expect(await runPython(producer, {}, py)).toEqual({
      value: 9,
      stdout: 'une fois\n',
      functions: [
        {
          name: 'total',
          signature: 'total(prix: int, quantite: int = 1) -> int',
          documentation: 'Prix total.',
          params: ['int', 'int'],
          returns: 'int',
        },
      ],
    })
    expect(
      await consume('const prix: number = 150; console.log(total(prix)); total(prix, quantite)', [
        { ...binding, source: producer + 'raise RuntimeError("ne pas rejouer")' },
      ]),
    ).toEqual({
      value: 600,
      stdout: '150\n',
      calls: [{ alias: 'total', count: 2, arguments: ['number', 'number'], result: 'number' }],
    })
    expect((await consume('42')).calls).toEqual([])
  })

  it('extrait les types partiels sans les noms, valeurs par défaut ou annotations exécutables', async () => {
    const program = [
      'from __future__ import annotations',
      'def lignes(x: list[dict[str, int | None]], /, choix="privé"): return x',
      'def constante() -> int: return 1',
      'def simple(x): return x',
      'def interdit(x: print("exécuté")): return x',
    ].join('\n')
    const { stdout, functions } = await runPython(program, {}, py)
    expect(stdout).toBe('')
    expect(functions).toEqual([
      {
        name: 'lignes',
        signature: "lignes(x: list[dict[str, int | None]], /, choix='privé')",
        documentation: '',
        params: ['list[dict[str, int | None]]', 'unknown'],
        returns: 'unknown',
      },
      {
        name: 'constante',
        signature: 'constante() -> int',
        documentation: '',
        params: [],
        returns: 'int',
      },
      { name: 'simple', signature: 'simple(x)', documentation: '' },
    ])
  })

  it('borne les signatures et les documents en unités UTF-16 et le manifeste en octets UTF-8', async () => {
    const pair = '\u{10437}'
    const doc = 'a'.repeat(511)
    const program = [
      'def tropLong(x="' + pair.repeat(260) + '"): return x',
      'def calcul(x):\n    """' + doc + pair + '"""\n    return x',
      ...Array.from(
        { length: 70 },
        (_, i) => 'def prix' + i + '(x):\n    """' + 'é'.repeat(512) + '"""\n    return x',
      ),
    ].join('\n')
    const { functions } = await runPython(program, {}, py)
    expect(functions?.[0]).toEqual({ name: 'calcul', signature: 'calcul(x)', documentation: doc })
    expect(functions!.length).toBeGreaterThan(1)
    expect(functions!.length).toBeLessThan(64)
    expect(new TextEncoder().encode(JSON.stringify(functions)).length).toBeLessThanOrEqual(65536)
  })

  it('plafonne les fonctions autonomes sans publier les noms privés ni les variables du carnet', async () => {
    const program = [
      'def _prive(): return 10',
      'def relire(): return seuil',
      'def dependre(x): return sum(x)',
      ...Array.from({ length: 70 }, (_, i) => 'def prix' + i + '(x): return x'),
    ].join('\n')
    const { functions } = await runPython(program, { seuil: 10, sum: 0 }, py)
    expect(functions?.map((fn) => fn.name)).toEqual(Array.from({ length: 64 }, (_, i) => 'prix' + i))
  })

  it('borne les liaisons et accepte les données structurées et les alias en JavaScript', async () => {
    const other = `def resume(lignes: list[dict]) -> dict:
    return {"montant": sum(x["prix"] for x in lignes), "nom": lignes[0]["nom"]}
`
    const code =
      'const r = resume([{prix: 3, nom:"é"}, {prix: 4}]); [r, tarif(r.montant, 2), typeof total]'
    const bindings = [
      { ...binding, alias: 'tarif' },
      {
        language: 'python' as const,
        revision: 1,
        cellId: 'a',
        alias: 'resume',
        name: 'resume',
        source: other,
      },
    ]
    const result = await consume(code, bindings, 'javascript')
    expect(result.value).toEqual([{ montant: 7, nom: 'é' }, 14, 'undefined'])
    expect(result.calls).toEqual([
      { alias: 'resume', count: 1, arguments: ['array'], result: 'object' },
      { alias: 'tarif', count: 1, arguments: ['number', 'number'], result: 'number' },
    ])
  })

  it('refuse les dépendances implicites, les définitions dynamiques et les effets de bord', async () => {
    const unsuitable = [
      'taxe = 2\ndef total(n): return n * taxe',
      'x = 2\ndef total(n): return [x for x in [n]] + [x]',
      'def total(n=abs(-1)): return n',
      'def total(n=[]): return n',
      'def total(n: str()): return n',
      '@staticmethod\ndef total(n): return n',
      'def total(n): return n.__class__',
      'def total(n): return globals()',
      'def total(n): return n\ndef total(n): return n + 1',
      'def total(n):\n    import os\n    return n',
    ]
    for (const program of unsuitable) {
      expect((await runPython(program, {}, py)).functions).toBeUndefined()
      await expect(consume('total(1)', [{ ...binding, source: program }])).rejects.toThrow(/autonome/)
    }
  })

  it('signale les arguments non JSON, les entiers non représentables et les erreurs Python', async () => {
    await expect(consume('total(undefined)')).rejects.toThrow(/JSON/)
    await expect(consume('total(10000000000, 10000000000)')).rejects.toThrow(/Entier/)
    await expect(consume('total()')).rejects.toThrow(/total.*TypeError/)
  })

  it('retire et révoque les fonctions en interactif, même copiées sous un autre nom', async () => {
    const vm = await createSandbox()
    const bridge = createPythonBridge(consumer, groupBindings([binding], {}))
    try {
      await runJavaScript('var total = 123', {}, 'javascript', vm)
      expect(
        (await runJavaScript('var copie = total; copie(2)', {}, 'javascript', vm, bridge)).value,
      ).toBe(2)
      bridge.dispose()
      expect((await runJavaScript('total', {}, 'javascript', vm)).value).toBe(123)
      await expect(runJavaScript('copie(4)', {}, 'javascript', vm)).rejects.toThrow(/expiré/)
    } finally {
      bridge.dispose()
      vm.dispose()
    }
  })

  it('refuse une collision ou un alias invalide avant le démarrage du worker', async () => {
    const session = new KernelSession()
    await expect(session.run('javascript', '', { total: 3 }, false, [binding])).rejects.toThrow(/nom/)
    await expect(session.run('typescript', '', {}, false, [binding, binding])).rejects.toThrow(/nom/)
    await expect(
      session.run('javascript', '', {}, false, [{ ...binding, alias: 'a;1' }]),
    ).rejects.toThrow(/alias/)
  })

  it('valide séparément le nom Python et son alias JavaScript sans modifier la casse', () => {
    for (const alias of ['globalThis', 'globalthis', 'isNaN', 'parseInt', 'def', 'a'.repeat(161)]) {
      expect(() => groupBindings([{ ...binding, alias }], {})).toThrow(/alias/)
    }
    const alias = 'b'.repeat(160)
    expect(groupBindings([{ ...binding, name: 'globalthis', alias }], {})[0].names).toEqual({
      [alias]: 'globalthis',
    })
  })
})
