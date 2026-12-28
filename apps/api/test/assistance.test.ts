import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { Assistance } from '../src/assistance/application/assistance'
import { configuredGenerators } from '../src/assistance/infrastructure/models'

const request = {
  instruction: 'Trie le tableau.',
  provider: 'ollama',
  language: 'python',
  source: 'a = [2, 1]',
}
const local = { OLLAMA_ENABLED: 'true', OLLAMA_MODEL: 'qwen2.5-coder:7b' }
const remote = {
  OPENROUTER_ENABLED: 'true',
  OPENROUTER_MODEL: 'example/model',
  OPENROUTER_API_KEY: 'test-secret',
}

test('aucun envoi implicite, fournisseur incomplet ou distant masqué en local', async () => {
  for (const env of [
    {},
    { OLLAMA_MODEL: 'local' },
    { ...local, OLLAMA_MODEL: 'remote:cloud' },
    { ...remote, OPENROUTER_ENABLED: '' },
    { ...remote, OPENROUTER_API_KEY: '' },
    { ...remote, OPENROUTER_MODEL: 'openrouter/auto' },
    { ...remote, OPENROUTER_MODEL: 'vendor/model:online' },
  ]) {
    let attempts = 0
    const service = new Assistance(
      configuredGenerators(env, async () => {
        attempts++
        return Response.error()
      }),
    )
    assert.deepEqual(service.capabilities(), { providers: [], models: {} })
    for (const provider of ['ollama', 'openrouter']) {
      await assert.rejects(service.suggest({ ...request, provider }), { reason: 'disabled' })
    }
    assert.equal(attempts, 0)
  }
})

test('Ollama reçoit uniquement la consigne et le bloc sélectionné après vérification du mode local', async () => {
  const calls: string[] = []
  const service = new Assistance(
    configuredGenerators(local, async (url, init) => {
      calls.push(String(url))
      assert.equal(init?.redirect, 'error')
      if (calls.length === 1) {
        assert.equal(init?.body, undefined)
        return Response.json({ cloud: { disabled: true } })
      }
      const params = JSON.parse(String(init?.body))
      assert.equal(params.model, local.OLLAMA_MODEL)
      assert.match(params.messages[0].content, /import numpy as np/)
      assert.match(params.messages[0].content, /import pandas as pd/)
      assert.match(params.messages[0].content, /ni d’installation/)
      assert.doesNotMatch(params.messages[0].content, /sans paquets tiers/)
      assert.deepEqual(JSON.parse(params.messages[1].content), {
        instruction: request.instruction,
        source: request.source,
      })
      assert.equal(params.tools, undefined)
      return Response.json({ done: true, message: { content: '```python\nsorted(a)\n```' } })
    }),
  )
  assert.deepEqual(await service.suggest(request), { source: 'sorted(a)' })
  assert.deepEqual(calls, ['http://127.0.0.1:11434/api/status', 'http://127.0.0.1:11434/api/chat'])
})

test('un démon Ollama dont le cloud est actif ou inconnu ne reçoit aucun contenu', async () => {
  for (const status of [{}, { cloud: { disabled: false } }]) {
    const calls: unknown[] = []
    const service = new Assistance(
      configuredGenerators({ ...local, ...remote }, async (_url, init) => {
        calls.push(init?.body)
        return Response.json(status)
      }),
    )
    await assert.rejects(service.suggest(request), { reason: 'localOnly' })
    assert.deepEqual(calls, [undefined])
  }
})

test('OpenRouter sous contrainte ZDR, sans outils ni repli et sans clé dans les capacités', async () => {
  const text = '```sql\nSELECT 5;\n```'
  const service = new Assistance(
    configuredGenerators(remote, async (url, init) => {
      assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
      assert.equal(init?.redirect, 'error')
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-secret')
      const params = JSON.parse(String(init?.body))
      assert.equal(params.model, 'example/model')
      assert.deepEqual(params.provider, { zdr: true, data_collection: 'deny', allow_fallbacks: false })
      assert.equal(params.models, undefined)
      assert.equal(params.tools, undefined)
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: text } }] })
    }),
  )
  assert.deepEqual(service.capabilities(), {
    providers: ['openrouter'],
    models: { openrouter: 'example/model' },
  })
  assert.deepEqual(await service.suggest({ ...request, provider: 'openrouter', language: 'markdown' }), {
    source: text,
  })
})

for (const provider of ['ollama', 'openrouter'] as const) {
  test(provider + ' reçoit le dialecte SQL choisi et uniquement le contexte autorisé', async () => {
    const prompts: { role: string; content: string }[][] = []
    const service = new Assistance(
      configuredGenerators({ ...local, ...remote }, async (url, init) => {
        if (String(url).endsWith('/api/status')) return Response.json({ cloud: { disabled: true } })
        prompts.push(JSON.parse(String(init?.body)).messages)
        const message = { content: '```sql\nSELECT 1\n```' }
        return Response.json(
          provider === 'ollama'
            ? { done: true, message }
            : { choices: [{ finish_reason: 'stop', message }] },
        )
      }),
    )
    const instruction = 'Compte les commandes.'
    const source = 'SELECT * FROM commandes'
    assert.deepEqual(await service.suggest({ provider, instruction, language: 'duckdb' }), {
      source: 'SELECT 1',
    })
    await service.suggest({ provider, instruction, language: 'sql', source })
    assert.equal(prompts.length, 2)
    assert.match(prompts[0][0].content, /DuckDB/)
    assert.doesNotMatch(prompts[0][0].content, /SQLite/)
    assert.deepEqual(JSON.parse(prompts[0][1].content), { instruction })
    assert.match(prompts[1][0].content, /SQLite/)
    assert.doesNotMatch(prompts[1][0].content, /DuckDB/)
    assert.deepEqual(JSON.parse(prompts[1][1].content), { instruction, source })
  })
}

test('réponse tronquée, trop grande ou invalide sans diagnostic sensible, sans nouvelle tentative', async () => {
  for (const answer of [
    new Response('test-secret', { status: 401 }),
    new Response('test-secret'),
    Response.json({ choices: [{ finish_reason: 'length', message: { content: 'incomplet' } }] }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'x'.repeat(24_001) } }] }),
    Response.json({
      extra: 'x'.repeat(512 * 1024),
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
    }),
  ]) {
    let calls = 0
    const service = new Assistance(
      configuredGenerators({ ...local, ...remote }, async () => {
        calls++
        return answer
      }),
    )
    await assert.rejects(service.suggest({ ...request, provider: 'openrouter' }), {
      message: 'unavailable',
    })
    assert.equal(calls, 1)
  }
})

test('deux générations simultanées maximum, expiration puis libération des places', async () => {
  const service = new Assistance(
    {
      ollama: {
        model: 'fake',
        generate: async (_input, signal) =>
          new Promise((resolve, reject) => {
            const timer = setTimeout(() => resolve('unexpected'), 200)
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer)
                reject(signal.reason)
              },
              { once: true },
            )
          }),
      },
    },
    15,
  )
  const pending = [1, 2].map(() => assert.rejects(service.suggest(request), { reason: 'timeout' }))
  await assert.rejects(service.suggest(request), { reason: 'busy' })
  await Promise.all(pending)
  await assert.rejects(service.suggest(request), { reason: 'timeout' })
})

test('une demande de carnet exclut le contenu du carnet ouvert et tout autre contexte', async () => {
  const notebook = { kind: 'notebook', provider: 'openrouter', instruction: 'Compare les ventes.' }
  const plan = JSON.stringify({
    title: 'Ventes',
    cells: [{ name: 'bilan', type: 'sql', source: 'SELECT 1', dependsOn: [] }],
  })
  let calls = 0
  const service = new Assistance(
    configuredGenerators(remote, async (_url, init) => {
      calls++
      const params = JSON.parse(String(init?.body))
      assert.deepEqual(params.provider, { zdr: true, data_collection: 'deny', allow_fallbacks: false })
      assert.deepEqual(params.response_format, { type: 'json_object' })
      assert.equal(params.tools, undefined)
      assert.equal(params.messages.length, 2)
      assert.match(params.messages[0].content, /dependsOn/)
      assert.match(params.messages[0].content, /SQLite par défaut/)
      assert.match(params.messages[0].content, /type sql et ajoute "engine":"duckdb"/)
      assert.match(params.messages[0].content, /"indicator":"sum"/)
      assert.match(params.messages[0].content, /import numpy as np et import pandas as pd/)
      assert.match(params.messages[0].content, /Type r uniquement sur demande explicite/)
      assert.deepEqual(JSON.parse(params.messages[1].content), { instruction: notebook.instruction })
      return Response.json({
        choices: [{ finish_reason: 'stop', message: { content: '```json\n' + plan + '\n```' } }],
      })
    }),
  )
  for (const additional of [
    { source: 'secret' },
    { source: '' },
    { kind: 'autre' },
    { cells: [] },
    { language: 'sql' },
    { language: 'duckdb' },
    { instruction: ' ' },
    { url: 'http://example.test' },
  ])
    await assert.rejects(service.suggest({ ...notebook, ...additional }), { reason: 'invalid' })
  assert.equal(calls, 0)
  assert.deepEqual(await service.suggest(notebook), { source: plan })
  assert.equal(calls, 1)
})

test('Ollama contrôle encore le mode local avant de demander un carnet JSON', async () => {
  const notebook = { kind: 'notebook', provider: 'ollama', instruction: 'Aide-moi à débuter.' }
  const calls: string[] = []
  const service = new Assistance(
    configuredGenerators(local, async (url, init) => {
      calls.push(String(url))
      if (calls.length === 1) return Response.json({ cloud: { disabled: true } })
      const params = JSON.parse(String(init?.body))
      assert.equal(params.format, 'json')
      assert.deepEqual(JSON.parse(params.messages[1].content), { instruction: notebook.instruction })
      return Response.json({ done: true, message: { content: '{}', tool_calls: [{ name: 'run' }] } })
    }),
  )
  await assert.rejects(service.suggest(notebook), { reason: 'unavailable' })
  assert.deepEqual(calls, ['http://127.0.0.1:11434/api/status', 'http://127.0.0.1:11434/api/chat'])
})
