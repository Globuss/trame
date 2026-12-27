import { createApp } from './app'

async function main() {
  const host = process.env.HOST || '127.0.0.1'
  const port = Number(process.env.PORT || 3333)
  if (!['127.0.0.1', '0.0.0.0'].includes(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid binding')
  }
  const app = await createApp(process.env)
  app.enableShutdownHooks()
  await app.listen(port, host)
  console.info('API prête sur http://' + host + ':' + port)
}

void main().catch(() => {
  console.error('Démarrage impossible. Vérifiez HOST, PORT et la disponibilité du port.')
  process.exitCode = 1
})
