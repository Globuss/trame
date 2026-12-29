import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { LaunchError, prepareApp, prepareEngines } from './trame-prepare.mjs'

const help = `npm run trame -- [options]

Prépare et lance Trame sur 127.0.0.1. Utilise Podman local s'il est prêt,
sinon les moteurs du navigateur. Les profils existants restent prioritaires.

  --port 3333   Port local (PORT ou 3333 par défaut)
  --no-open     Afficher l'adresse sans ouvrir de navigateur
  --browser     Utiliser uniquement les moteurs du navigateur
  --podman      Exiger Podman local
  --lake        Exiger Podman local et préparer DuckLake
  --help, -h    Afficher cette aide

Sur macOS, --podman et --lake démarrent la machine trame-runner si elle existe.
Voir runners/README.md pour la créer. Ctrl+C arrête le serveur et laisse la machine active.`

function options() {
  let values
  try {
    values = parseArgs({
      options: {
        port: { type: 'string' },
        'no-open': { type: 'boolean' },
        browser: { type: 'boolean' },
        podman: { type: 'boolean' },
        lake: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values
  } catch {
    throw new LaunchError('Option non reconnue. Consultez npm run trame -- --help.')
  }
  if (values.help) return values
  if (values.browser && (values.podman || values.lake))
    throw new LaunchError('Utilisez --browser sans --podman ni --lake.')
  const port = values.port ?? process.env.PORT ?? '3333'
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    throw new LaunchError('Indiquez un port entre 1 et 65535 avec --port.')
  return { ...values, port: Number(port) }
}

function openBrowser(url) {
  const command =
    process.platform === 'win32' ? 'rundll32.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url]
  // Ne pas transmettre les profils ni les identifiants de l'assistant au navigateur.
  const env = {}
  for (const key of [
    'PATH',
    'HOME',
    'SystemRoot',
    'USERPROFILE',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XDG_RUNTIME_DIR',
    'DBUS_SESSION_BUS_ADDRESS',
    'XAUTHORITY',
    'LANG',
  ])
    if (process.env[key]) env[key] = process.env[key]
  const child = spawn(command, args, { env, stdio: 'ignore', detached: true })
  child.once('error', () => console.warn('Ouvrez l’adresse ci-dessus dans votre navigateur.'))
  child.unref()
}

async function main() {
  const flags = options()
  if (flags.help) return console.info(help)
  process.chdir(resolve(import.meta.dirname, '..'))
  prepareApp()
  process.env.NODE_ENV = 'production'
  const env = { ...process.env, HOST: '127.0.0.1', PORT: String(flags.port) }
  await prepareEngines(env, flags)
  const { createApp } = await import('../dist/apps/api/app.js')
  const app = await createApp(env)
  app.enableShutdownHooks()
  try {
    await app.listen(flags.port, env.HOST)
  } catch (error) {
    await app.close()
    if (error.code === 'EADDRINUSE')
      throw new LaunchError(
        `Port ${flags.port} déjà utilisé. Arrêtez le serveur existant ou indiquez un autre port avec --port.`,
      )
    throw new LaunchError(
      'Écoute impossible sur le port local demandé. Vérifiez le port et les permissions.',
    )
  }
  const url = `http://${env.HOST}:${flags.port}/`
  if (env.TRAME_RUNNERS)
    console.info(env.TRAME_LAKE_IMAGE ? 'Podman et DuckLake activés.' : 'Podman activé.')
  console.info(`Trame est prête sur ${url}`)
  console.info('Ctrl+C pour arrêter le serveur.')
  if (!flags['no-open']) openBrowser(url)
}

main().catch((error) => {
  console.error(
    error instanceof LaunchError
      ? error.message
      : 'Démarrage impossible. Vérifiez les fichiers de Trame et la configuration des environnements.',
  )
  process.exitCode = 1
})
