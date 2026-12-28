import { createApp } from './app'
import { isLoopbackHost } from './loopback'

async function main() {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 3333)
  if (
    (!isLoopbackHost(host) && host !== '0.0.0.0') ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('Invalid binding')
  }
  const app = await createApp(process.env)
  app.enableShutdownHooks()
  await app.listen(port, host)
  console.info('API prête sur ' + (await app.getUrl()))
}

void main().catch(() => {
  console.error('Démarrage impossible. Vérifiez HOST, PORT et la disponibilité du port.')
  process.exitCode = 1
})
