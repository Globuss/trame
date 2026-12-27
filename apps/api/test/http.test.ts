import { strict as assert } from 'node:assert'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createApp } from '../src/app'

async function listen(t: TestContext, env: NodeJS.ProcessEnv, send: typeof fetch, directory?: string) {
  const app = await createApp(env, send, directory)
  t.after(() => app.close())
  await app.listen(0, '127.0.0.1')
  return app.getUrl()
}

const request = { instruction: 'Un résultat', provider: 'openrouter', language: 'sql' }

test('démarrage hors ligne, santé et capacités, validation HTTP avant toute génération', async (t) => {
  const base = await listen(t, {}, async () => assert.fail('aucun envoi attendu'))
  const health = await fetch(base + '/api/health')
  assert.deepEqual(await health.json(), { status: 'ok' })
  const caps = await fetch(base + '/api/capabilities')
  assert.equal(caps.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await caps.json(), { providers: [], models: {} })
  const post = (body: string, origin = base, type = 'application/json') =>
    fetch(base + '/api/assist', {
      method: 'POST',
      headers: { 'Content-Type': type, Origin: origin },
      body,
    })
  const body = JSON.stringify(request)
  assert.equal((await post(body)).status, 403)
  assert.equal((await post(body, base, 'text/plain')).status, 415)
  assert.equal((await post(JSON.stringify({ s: 'x'.repeat(65_536) }))).status, 413)
  const malformed = await post('{"test-secret"')
  assert.equal(malformed.status, 400)
  assert.doesNotMatch(await malformed.text(), /test-secret/)
  for (const invalid of [
    [],
    {},
    { ...request, instruction: '  ' },
    { ...request, instruction: 'x'.repeat(4_001) },
    { ...request, source: 'x'.repeat(24_001) },
    { ...request, source: 12 },
    { ...request, language: 'bash' },
    { ...request, provider: 'other' },
    { ...request, url: 'https://example.org' },
    { ...request, key: 'secret' },
  ]) {
    assert.equal((await post(JSON.stringify(invalid))).status, 400)
  }
})

test('seule une requête locale explicite peut solliciter le fournisseur activé', async (t) => {
  let calls = 0
  const base = await listen(
    t,
    {
      OPENROUTER_ENABLED: 'true',
      OPENROUTER_MODEL: 'test/model',
      OPENROUTER_API_KEY: 'test-secret',
    },
    async () => {
      calls++
      if (calls === 2) throw new Error('test-secret')
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'SELECT 1;' } }] })
    },
  )
  const post = (headers: Record<string, string>) =>
    fetch(base + '/api/assist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(request),
    })
  assert.equal((await post({})).status, 403)
  assert.equal((await post({ Origin: 'https://example.org' })).status, 403)
  assert.equal((await post({ Origin: 'null' })).status, 403)
  assert.equal(calls, 0)
  const result = await post({ Origin: 'http://localhost:5173' })
  assert.equal(result.status, 200)
  assert.deepEqual(await result.json(), { source: 'SELECT 1;' })
  const error = await post({ Origin: base })
  assert.equal(error.status, 502)
  assert.doesNotMatch(await error.text(), /test-secret/)
  assert.equal(calls, 2)
})

test('production locale, CSP restrictive, WebAssembly et refus des chemins hors du build', async (t) => {
  const directory = await mkdtemp(join(__dirname, 'fixture-'))
  t.after(() => rm(directory, { force: true, recursive: true }))
  await writeFile(join(directory, 'index.html'), '<html>carnets</html>')
  await writeFile(join(directory, 'calc.wasm'), 'wasm')
  await symlink(__filename, join(directory, 'outside.txt'))
  const base = await listen(
    t,
    { NODE_ENV: 'production' },
    async () => assert.fail('aucun envoi attendu'),
    directory,
  )
  const homepage = await fetch(base)
  assert.equal(homepage.status, 200)
  assert.equal(await homepage.text(), '<html>carnets</html>')
  const csp = homepage.headers.get('content-security-policy') ?? ''
  assert.match(csp, /connect-src 'self';/)
  assert.match(csp, /frame-ancestors 'none'/)
  assert.doesNotMatch(csp, /'unsafe-eval'/)
  assert.equal((await fetch(base + '/calc.wasm')).headers.get('content-type'), 'application/wasm')
  assert.equal((await fetch(base + '/api/health')).status, 200)
  assert.equal(
    (await fetch(base + '/api/health', { headers: { Origin: 'http://localhost:5173' } })).status,
    403,
  )
  for (const path of ['/outside.txt', '/..%2fhttp.test.ts', '/.env', '/api/unknown']) {
    assert.equal((await fetch(base + path)).status, 404)
  }
})
