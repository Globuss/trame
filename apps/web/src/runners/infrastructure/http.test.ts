import { describe, expect, it, vi } from 'vitest'
import { IsolatedExecution, RunnerRequestError, type RunnerProfile } from '../application/execution'
import { HttpRunners } from './http'

const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['rust'],
  timeoutMs: 30000,
  memoryMiB: 768,
  maxFileMiB: 0,
  cpus: 1,
}

function run(request: typeof fetch, signal = new AbortController().signal) {
  return new HttpRunners(request).execute(
    profile,
    { language: 'rust', source: '42', inputs: {}, files: {} },
    signal,
  )
}

describe('Transport des diagnostics de calcul', () => {
  it('réserve la restitution partielle aux lectures DuckDB qui la demandent', async () => {
    const preview = { value: [{ i: 1 }], stdout: '', truncated: true }
    const http = new HttpRunners(async (_url, init) => {
      const body = await (init!.body as Blob).arrayBuffer()
      const size = new DataView(body).getUint32(0)
      const meta = JSON.parse(new TextDecoder().decode(body.slice(4, 4 + size)))
      expect(meta.allowPreview).toBe(meta.source === 'SELECT i FROM ventes' ? true : undefined)
      return Response.json(preview)
    })
    const runner = new IsolatedExecution({ ...profile, languages: ['duckdb'] }, http)
    const select = runner.run('duckdb', 'SELECT i FROM ventes', {}, false, undefined, {}, true)
    await expect(select).resolves.toEqual(preview)
    await expect(runner.run('duckdb', 'DELETE FROM ventes', {})).rejects.toThrow(/Aperçu DuckDB/)
  })

  it('conserve l’origine du POST local même si la page masque le référent', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ value: 42, stdout: '' }))
    await run(request)
    expect(request.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      mode: 'same-origin',
      referrerPolicy: 'same-origin',
      redirect: 'error',
    })
  })

  it.each([403, 415, 502])('conserve HTTP %i sans recopier une page d’erreur', async (status) => {
    const failure = run(async () => new Response('<p>privé</p>', { status }))
    await expect(failure).rejects.toBeInstanceOf(RunnerRequestError)
    await expect(failure).rejects.toMatchObject({
      status,
      message: expect.stringContaining('HTTP ' + status),
    })
    await expect(failure).rejects.not.toThrow(/privé/)
  })

  it('réserve le détail JSON à la cellule en erreur et distingue un échec du code', async () => {
    const request = async () => Response.json({ message: 'Profil modifié' }, { status: 409 })
    await expect(run(request)).rejects.toThrow(/HTTP 409.*Profil modifié/)
    await expect(new HttpRunners(request).catalog(new AbortController().signal)).rejects.not.toThrow(
      /Profil modifié/,
    )
    const failure = run(async () => Response.json({ error: 'Compilation Rust impossible.' }))
    await expect(failure).rejects.not.toBeInstanceOf(RunnerRequestError)
    await expect(failure).rejects.toThrow('Compilation Rust impossible.')
  })

  it('identifie une déconnexion avant ou pendant la lecture sans exposer la cause brute', async () => {
    const error = new TypeError('chemin privé')
    const offline = run(vi.fn<typeof fetch>().mockRejectedValue(error))
    const interrupted = run(
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.error(error)
            },
          }),
        ),
    )
    for (const failure of [offline, interrupted]) {
      await expect(failure).rejects.toMatchObject({
        status: 0,
        message: expect.stringMatching(/Connexion/),
      })
      await expect(failure).rejects.not.toThrow(/privé/)
    }
  })

  it('laisse une annulation explicite prioritaire sur une erreur réseau', async () => {
    const controller = new AbortController()
    const request = async () => {
      controller.abort()
      throw new TypeError('Interruption du flux')
    }
    await expect(run(request, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})
