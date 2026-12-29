import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

// Seules ces erreurs contrôlées sont affichées. Les erreurs natives peuvent inclure la configuration.
export class LaunchError extends Error {}

function runNode(args, failure) {
  const env = { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', NX_TUI: 'false' }
  for (const key of Object.keys(env)) if (/^(TRAME|OPENROUTER|OLLAMA)_/.test(key)) delete env[key]
  try {
    execFileSync(process.execPath, args, { stdio: 'inherit', env })
  } catch {
    throw new LaunchError(failure)
  }
}

function npm(args, failure) {
  if (!process.env.npm_execpath) throw new LaunchError('Lancez Trame avec npm run trame.')
  runNode([process.env.npm_execpath, ...args], failure)
}

function installed() {
  const manifest = 'node_modules/.package-lock.json'
  if (!existsSync(manifest)) return false
  const requested = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages
  const local = JSON.parse(readFileSync(manifest, 'utf8')).packages
  return Object.entries(requested).every(([name, pkg]) => {
    if (!name || (pkg.optional && !local[name])) return true
    return (
      local[name]?.version === pkg.version &&
      local[name]?.integrity === pkg.integrity &&
      existsSync(join(name, 'package.json'))
    )
  })
}

function files(directory) {
  return readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
}

// L’empreinte reste valable même quand Nx restaure des sorties avec leurs anciennes dates.
function fingerprint() {
  const hash = createHash('sha256')
  const inputs = [
    'package.json',
    'package-lock.json',
    'nx.json',
    'tsconfig.base.json',
    'tools/assets.mjs',
    ...files('apps').filter((name) => !name.startsWith(join('apps', 'web', 'public', 'kernels'))),
    ...files('libs'),
  ]
  for (const name of inputs.sort()) {
    if (/\.(?:[cm]?[jt]sx?|py|css|html|svg|json)$/.test(name))
      hash.update(name).update('\0').update(readFileSync(name)).update('\0')
  }
  return hash.digest('hex')
}

export function prepareApp() {
  const install = !installed()
  if (install) {
    console.info('Installation des dépendances de Trame…')
    npm(
      ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
      'Installation npm impossible.',
    )
  }
  const stamp = 'dist/.trame-build'
  const version = fingerprint()
  if (
    !install &&
    existsSync('dist/apps/api/app.js') &&
    existsSync('dist/apps/web/index.html') &&
    existsSync(stamp) &&
    readFileSync(stamp, 'utf8') === version
  )
    return
  console.info('Préparation de l’interface et du serveur…')
  npm(['run', 'build'], 'Compilation de Trame impossible. Consultez le diagnostic ci-dessus.')
  writeFileSync(stamp, version)
}

function lakeImage() {
  const file = '.lake-image.local'
  const inputs = [
    'tools/lake/build.mjs',
    'tools/runners/images.mjs',
    'runners/python/tables.py',
    ...files('runners/lake'),
  ]
  const modified = existsSync(file) ? statSync(file).mtimeMs : 0
  if (!modified || inputs.some((source) => statSync(source).mtimeMs > modified)) {
    console.info('Préparation de l’image DuckLake…')
    runNode(['tools/lake/build.mjs'], 'Construction de l’image DuckLake impossible.')
  }
  return readFileSync(file, 'utf8').trim()
}

function privateMount() {
  const uid = process.getuid()
  if (!uid) throw new LaunchError('Lancez Trame avec un compte non privilégié.')
  const path = '/private/tmp/trame-podman-' + uid
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
  const stat = lstatSync(path)
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o7777) !== 0o700)
    throw new LaunchError(
      'Dossier de montage non privé. Vérifiez les permissions dans runners/README.md.',
    )
}

export function startMacMachine(exec = execFileSync, mount = privateMount) {
  const env = {}
  for (const key of [
    'PATH',
    'HOME',
    'USER',
    'LOGNAME',
    'TMPDIR',
    'XDG_RUNTIME_DIR',
    'XDG_DATA_HOME',
    'XDG_CONFIG_HOME',
  ])
    if (process.env[key]) env[key] = process.env[key]
  const machine = (...args) =>
    exec('podman', ['machine', ...args, 'trame-runner'], {
      env,
      encoding: 'utf8',
      timeout: 90_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  let state
  try {
    state = machine('inspect', '--format', '{{.State}}')
  } catch {
    throw new LaunchError(
      'Machine trame-runner introuvable. Vérifiez Podman et suivez runners/README.md pour la créer avec podman machine init.',
    )
  }
  if (state !== 'stopped') return
  mount()
  console.info('Démarrage de la machine Podman trame-runner…')
  try {
    machine('start', '--update-connection=false')
  } catch {
    throw new LaunchError(
      'Échec du démarrage de trame-runner. Vérifiez son état avec podman machine list.',
    )
  }
}

export async function prepareEngines(env, options) {
  if (options.browser) {
    delete env.TRAME_RUNNERS
    delete env.TRAME_LAKE_IMAGE
    return
  }
  if (process.platform === 'darwin' && (options.podman || options.lake)) startMacMachine()
  const { Podman } = await import('../dist/apps/api/runners/infrastructure/podman.js')
  if (!(await new Podman().ready(AbortSignal.timeout(8000)))) {
    if (options.podman || options.lake || env.TRAME_RUNNERS || env.TRAME_LAKE_IMAGE)
      throw new LaunchError(
        'Podman local indisponible. Vérifiez le mode rootless et les prérequis de runners/README.md. ' +
          'Pour démarrer sans Podman, utilisez npm run trame -- --browser.',
      )
    console.info('Podman indisponible. Les calculs restent dans le navigateur.')
    return
  }
  if (!env.TRAME_RUNNERS) {
    const file = '.runners.generated.local'
    if (!existsSync(file)) {
      console.info('Première construction des images Podman du profil Analyse…')
      npm(['run', 'runners:build'], 'Construction des images impossible. Vérifiez runners/README.md.')
    }
    env.TRAME_RUNNERS = readFileSync(file, 'utf8').trim()
    if (!env.TRAME_RUNNERS) throw new LaunchError('Profil vide. Relancez npm run runners:build.')
  }
  if (options.lake && !env.TRAME_LAKE_IMAGE) env.TRAME_LAKE_IMAGE = lakeImage()
  if ((options.lake || env.TRAME_LAKE_IMAGE) && !/^sha256:[a-f0-9]{64}$/.test(env.TRAME_LAKE_IMAGE))
    throw new LaunchError(
      'Identifiant d’image DuckLake invalide. Vérifiez TRAME_LAKE_IMAGE ou .lake-image.local.',
    )
}
