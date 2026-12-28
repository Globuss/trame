import type { PyodideAPI } from 'pyodide'

const packages = ['numpy', 'pandas'] as const
const wheelNames = new Set([...packages, 'python-dateutil', 'pytz', 'six'])
type PackageName = (typeof packages)[number]
type Manifest = PyodideAPI['lockfile']['packages']

// Pyodide utilise fetch pour lire les wheels du navigateur. La fonction est
// masquée hors de loadPackage et une référence copiée cesse aussi de fonctionner.
export function localWheels(manifest: Manifest, indexURL: string, fetchAsset: typeof fetch) {
  let active: typeof fetch | undefined
  return {
    get fetch() {
      return active
    },
    async duringLoad(names: PackageName[], load: () => Promise<void>) {
      const paths = new Map<string, string>()
      const wanted = new Set<string>(names)
      for (const name of wanted) {
        const wheel = manifest[name]
        if (
          !wheelNames.has(name) ||
          !wheel ||
          !/^[\w.-]+\.whl$/.test(wheel.file_name) ||
          !/^[a-f0-9]{64}$/.test(wheel.sha256)
        )
          throw new Error('Entrée de paquet Pyodide non autorisée.')
        const digest = btoa(
          String.fromCharCode(...wheel.sha256.match(/../g)!.map((p) => parseInt(p, 16))),
        )
        paths.set(new URL(wheel.file_name, indexURL).href, 'sha256-' + digest)
        for (const dep of wheel.depends) wanted.add(dep)
      }
      const read: typeof fetch = async (input) => {
        const url = input instanceof URL ? input.href : typeof input === 'string' ? input : ''
        const integrity = paths.get(url)
        if (active !== read || !integrity)
          throw new Error('Seuls les fichiers locaux du paquet demandé sont accessibles.')
        return fetchAsset(url, {
          method: 'GET',
          mode: 'same-origin',
          redirect: 'error',
          credentials: 'omit',
          integrity,
        })
      }
      active = read
      try {
        await load()
      } finally {
        active = undefined
      }
    },
  }
}

const gates = new WeakMap<PyodideAPI, ReturnType<typeof localWheels>>()

export function restrictPythonFetch(py: PyodideAPI, indexURL: string) {
  const gate = localWheels(py.lockfile.packages, indexURL, self.fetch.bind(self))
  gates.set(py, gate)
  Object.defineProperty(self, 'fetch', { configurable: false, get: () => gate.fetch })
}

// _source est déjà une chaîne installée par le moteur. Seuls les vrais nœuds
// d'import sont retenus, y compris les alias, sous-modules et imports multiples.
export async function loadImportedPackages(py: PyodideAPI, source: string) {
  if (!source.includes('import') || !packages.some((name) => source.includes(name))) return
  const roots: string[] = JSON.parse(
    py.runPython(`
import ast, json
def _package_roots(source):
    names = set()
    for node in ast.walk(ast.parse(source, filename="cellule.py")):
        if isinstance(node, ast.Import):
            names.update(item.name.split(".")[0] for item in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            names.add(node.module.split(".")[0])
    return json.dumps(list(names))
_package_roots(_source)
`),
  )
  const names = packages.filter(
    (name) => roots.includes(name) && !Object.hasOwn(py.loadedPackages, name),
  )
  if (!names.length) return
  const load = async () => {
    await py.loadPackage(names, {
      checkIntegrity: true,
      messageCallback: () => {},
      errorCallback: () => {},
    })
    if (names.some((name) => !Object.hasOwn(py.loadedPackages, name)))
      throw new Error('Paquet Python local manquant.')
  }
  const gate = gates.get(py)
  if (!gate) throw new Error('Ce moteur Python ne dispose pas de paquets locaux configurés.')
  try {
    await gate.duringLoad(names, load)
  } catch {
    throw new Error(
      'Chargement local impossible pour ' +
        names.join(', ') +
        '. Vérifiez les fichiers Pyodide préparés avec npm run assets.',
    )
  }
}
