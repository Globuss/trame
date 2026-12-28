import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { loadPyodide, type PyodideAPI } from 'pyodide'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runPython } from './python'
import { createLivePythonBridge } from './python-live'
import { runJavaScript } from './javascript'
import { localWheels, restrictPythonFetch } from './python-packages'

const indexURL = fileURLToPath(new URL('../../../apps/web/public/kernels/python/', import.meta.url))
const server = 'https://trame.invalid/kernels/python/'
const manifest: PyodideAPI['lockfile']['packages'] = createRequire(import.meta.url)(
  'pyodide/pyodide-lock.json',
).packages

describe('Paquets Python locaux', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('limite les requêtes à la roue demandée et ferme l’accès après le chargement', async () => {
    const request = vi.fn(async () => new Response())
    const gate = localWheels(manifest, server, request)
    const numpy = server + manifest.numpy.file_name
    expect(gate.fetch).toBeUndefined()
    let copy: typeof fetch | undefined
    await gate.duringLoad(['numpy'], async () => {
      copy = gate.fetch!
      await copy(new URL(numpy))
      await expect(copy(server + manifest.pandas.file_name)).rejects.toThrow(/locaux/)
      await expect(copy('https://outside.invalid/' + manifest.numpy.file_name)).rejects.toThrow(/locaux/)
      await expect(copy(numpy + '?x')).rejects.toThrow(/locaux/)
    })
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(numpy, {
      method: 'GET',
      mode: 'same-origin',
      credentials: 'omit',
      redirect: 'error',
      integrity: 'sha256-' + Buffer.from(manifest.numpy.sha256, 'hex').toString('base64'),
    })
    expect(gate.fetch).toBeUndefined()
    await expect(copy!(numpy)).rejects.toThrow(/locaux/)
    await expect(
      gate.duringLoad(['pandas'], async () => {
        await gate.fetch!(server + manifest.six.file_name)
        throw new Error('échec')
      }),
    ).rejects.toThrow(/échec/)
    expect(gate.fetch).toBeUndefined()
  })

  it('refuse une URL réseau introduite dans le manifeste', async () => {
    const gate = localWheels(
      {
        ...manifest,
        numpy: { ...manifest.numpy, file_name: 'https://outside.invalid/py.whl' },
      },
      server,
      vi.fn(),
    )
    await expect(gate.duringLoad(['numpy'], async () => {})).rejects.toThrow(/autorisée/)
  })

  it.runIf(existsSync(indexURL + manifest.pandas.file_name))(
    'charge NumPy puis pandas depuis les binaires préparés par npm run assets sans accès réseau',
    async () => {
      for (const name of ['numpy', 'pandas', 'python-dateutil', 'pytz', 'six']) {
        const packageInfo = manifest[name]
        const bytes = readFileSync(indexURL + packageInfo.file_name)
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(packageInfo.sha256)
      }
      const network = vi.fn(async () => {
        throw new Error('Aucun réseau autorisé.')
      })
      vi.stubGlobal('fetch', network)
      const py = await loadPyodide({
        indexURL,
        packageBaseUrl: indexURL,
        packageCacheDir: indexURL,
        jsglobals: Object.create(null),
      })
      vi.stubGlobal('self', { fetch: network })
      restrictPythonFetch(py, server)
      const run = (source: string, inputs = {}) => runPython(source, inputs, py, true)
      await run('# import numpy\n"import pandas as pd"')
      await expect(run('__import__("numpy")')).rejects.toThrow(/numpy/)
      await expect(run('import micropip')).rejects.toThrow(/micropip/)
      expect(Object.keys(py.loadedPackages)).toEqual([])
      const numpy = await run(
        'from numpy.linalg import norm\nimport numpy as np\n[np.__version__, norm([3, 4]), np.arange(3)]',
      )
      expect(numpy.value).toEqual([manifest.numpy.version, 5, [0, 1, 2]])
      expect(Object.keys(py.loadedPackages)).toEqual(['numpy'])
      expect((await run('np.int64(42)')).value).toBe(42)
      const lignes = [
        { secteur: 'A', prix: 2 },
        { secteur: 'A', prix: 5 },
      ]
      const pandas = await run(
        'import pandas as pd\ndf = pd.DataFrame(lignes)\ndf.groupby("secteur", as_index=False).sum()',
        { lignes },
      )
      expect(pandas.value).toEqual([{ secteur: 'A', prix: 7 }])
      expect((await run('[pd.__version__, df["prix"]]')).value).toEqual([
        manifest.pandas.version,
        [2, 5],
      ])
      expect((await run('pd.DataFrame({"prix": [1, np.nan]})')).value).toEqual([
        { prix: 1 },
        { prix: null },
      ])
      expect((await run('pd.Series([pd.Timestamp("2026-02-02"), pd.NaT])')).value).toEqual([
        '2026-02-02T00:00:00',
        null,
      ])
      const { publication } = await run(
        'def analyser(): return {"moyenne": np.mean(df["prix"]), "ventes": df}',
      )
      const bridge = createLivePythonBridge(py, [
        { alias: 'bilan', name: 'analyser', publication: publication! },
      ])
      try {
        const result = await runJavaScript('bilan()', {}, 'typescript', undefined, bridge)
        expect(result.value).toEqual({ moyenne: 3.5, ventes: lignes })
      } finally {
        bridge.dispose()
      }
      expect(Object.keys(py.loadedPackages).sort()).toEqual([
        'numpy',
        'pandas',
        'python-dateutil',
        'pytz',
        'six',
      ])
      await expect(run('pd.DataFrame([[1, 2]], columns=["a","a"])')).rejects.toThrow(/distincts/)
      await expect(run('np.array([np.nan])')).rejects.toThrow(/JSON/)
      await expect(run('from js import fetch')).rejects.toThrow(/ImportError/)
      expect(self.fetch).toBeUndefined()
      expect(network).not.toHaveBeenCalled()
    },
    30_000,
  )
})
