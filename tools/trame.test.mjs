import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { startMacMachine } from './trame-prepare.mjs'

// Exercer le lanceur complet sans réseau, sans port, sans npm et sans toucher à Podman.
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'trame-cli-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const path = (name) => join(cwd, name)
  function write(name, text) {
    mkdirSync(dirname(path(name)), { recursive: true })
    writeFileSync(path(name), text, { mode: 0o700 })
  }
  for (const name of [
    'package.json',
    'nx.json',
    'tsconfig.base.json',
    'apps/source.ts',
    'tools/assets.mjs',
    'libs/lib.ts',
    'runners/lake/Containerfile',
    'tools/runners/images.mjs',
    'runners/python/tables.py',
  ])
    write(name, '{}')
  for (const tool of ['trame.mjs', 'trame-prepare.mjs'])
    copyFileSync(join(import.meta.dirname, tool), path('tools/' + tool))
  write('package-lock.json', '{"packages":{}}')
  write('podman', '#!/bin/sh\necho running\n')
  write(
    'fake-npm.cjs',
    `
    const fs = require('node:fs')
    if (process.env.OPENROUTER_API_KEY || process.env.TRAME_RUNNERS || process.env.TRAME_LAKE_IMAGE) process.exit(1)
    console.log('NPM', process.argv.slice(2).join(' '))
    if (process.argv[2] === 'ci') {
      fs.mkdirSync('node_modules', {recursive:true})
      fs.copyFileSync('package-lock.json', 'node_modules/.package-lock.json')
    }
    if (process.argv[3] === 'runners:build') fs.writeFileSync('.runners.generated.local','analyse')
  `,
  )
  write(
    'tools/lake/build.mjs',
    `
    import { writeFileSync } from 'node:fs'
    console.log('BUILD_LAKE')
    writeFileSync('.lake-image.local','sha256:' + 'b'.repeat(64) + '\\n')
  `,
  )
  write('dist/apps/web/index.html', '')
  write(
    'dist/apps/api/runners/infrastructure/podman.js',
    `
    exports.Podman = class {
      ready() { console.log('PODMAN'); return process.env.READY === 'yes' }
    }
  `,
  )
  write(
    'dist/apps/api/app.js',
    `
    exports.createApp = async env => ({
      enableShutdownHooks() { this.hooks = true },
      listen(port, host) {
        if (!this.hooks || env.NODE_ENV !== 'production' || env.HOST !== host ||
            env.PORT !== String(port) || host !== '127.0.0.1') throw Error()
        if (env.BUSY) throw Object.assign(Error(env.TRAME_RUNNERS), {code:'EADDRINUSE'})
        console.log('ACTIVE', !!env.TRAME_RUNNERS, !!env.TRAME_LAKE_IMAGE)
      },
      close() { console.log('CLOSED') }
    })
  `,
  )
  function run(args = [], env = {}, exit = 0) {
    const { status, stderr, stdout } = spawnSync(
      process.execPath,
      ['tools/trame.mjs', '--no-open', ...args],
      {
        cwd,
        encoding: 'utf8',
        timeout: 10000,
        env: {
          PATH: cwd,
          HOST: '0.0.0.0',
          SystemRoot: process.env.SystemRoot,
          npm_execpath: path('fake-npm.cjs'),
          ...env,
        },
      },
    )
    const output = stdout + stderr
    assert.equal(status, exit, output)
    assert.doesNotMatch(output, /confidentiel/)
    return output
  }
  return { run, write, path }
}

test('aide et validation des options avant toute préparation', (t) => {
  const { run } = fixture(t)
  assert.match(run(['--help']), /--lake/)
  for (const args of [
    ['--port', '1e3'],
    ['--port', '65536'],
    ['--browser', '--lake'],
    ['--podman', '--browser'],
    ['--confidentiel'],
  ]) {
    assert.doesNotMatch(run(args, {}, 1), /NPM|PODMAN|ACTIVE/)
  }
})

test('premier démarrage, relance en cache et reconstruction sur modification', (t) => {
  const { run, write } = fixture(t)
  const initial = run()
  assert.match(initial, /NPM ci .*--ignore-scripts/)
  assert.match(initial, /NPM run build/)
  assert.match(initial, /ACTIVE false false/)
  assert.match(initial, /http:\/\/127\.0\.0\.1:3333\//)
  assert.doesNotMatch(run(), /NPM/)
  write('apps/source.ts', 'const a = 1')
  const rebuild = run()
  assert.doesNotMatch(rebuild, /NPM ci/)
  assert.match(rebuild, /NPM run build/)
})

test('le navigateur explicite neutralise les profils et le stockage, le port CLI prime', (t) => {
  const { run } = fixture(t)
  const output = run(['--browser', '--port', '4444'], {
    PORT: '5555',
    TRAME_RUNNERS: 'confidentiel',
    TRAME_LAKE_IMAGE: 'confidentiel',
    OPENROUTER_API_KEY: 'confidentiel',
  })
  assert.doesNotMatch(output, /PODMAN|BUILD_LAKE/)
  assert.match(output, /ACTIVE false false/)
  assert.match(output, /127\.0\.0\.1:4444/)
})

test('un port occupé ferme Nest sans exposer de configuration ni annoncer une URL', (t) => {
  const { run } = fixture(t)
  const output = run([], { PORT: '5555', READY: 'yes', BUSY: 'yes', TRAME_RUNNERS: 'confidentiel' }, 1)
  assert.match(output, /CLOSED/)
  assert.match(output, /5555 déjà utilisé/)
  assert.doesNotMatch(output, /http:|runners:build/)
})

test('prépare les images manquantes et réutilise les profils existants', (t) => {
  const { run, path } = fixture(t)
  assert.match(run(['--podman'], {}, 1), /indisponible/)
  const ready = { READY: 'yes' }
  const output = run(['--lake'], ready)
  assert.match(output, /NPM run runners:build/)
  assert.match(output, /BUILD_LAKE/)
  assert.match(output, /ACTIVE true true/)
  assert.doesNotMatch(run(['--lake'], ready), /BUILD_LAKE|runners:build/)
  const later = new Date(Date.now() + 2000)
  utimesSync(path('runners/python/tables.py'), later, later)
  assert.match(run(['--lake'], ready), /BUILD_LAKE/)
  utimesSync(path('runners/python/tables.py'), 1, 1)
  assert.doesNotMatch(run(['--lake'], ready), /BUILD_LAKE/)
  utimesSync(path('.lake-image.local'), 1, 1)
  assert.match(run(['--lake'], ready), /BUILD_LAKE/)
})

test('les images explicites priment sur la génération et les identifiants invalides sont refusés', (t) => {
  const { run } = fixture(t)
  const env = {
    READY: 'yes',
    TRAME_RUNNERS: 'confidentiel',
    TRAME_LAKE_IMAGE: 'sha256:' + 'a'.repeat(64),
  }
  const output = run(['--lake'], env)
  assert.doesNotMatch(output, /BUILD_LAKE|runners:build/)
  assert.match(output, /ACTIVE true true/)
  assert.match(run(['--lake'], { ...env, TRAME_LAKE_IMAGE: 'confidentiel' }, 1), /Identifiant/)
})

test('macOS démarre seulement trame-runner arrêtée, sans modifier la connexion par défaut', () => {
  const commands = []
  for (const state of ['running', 'stopped']) {
    startMacMachine(
      (program, args) => {
        assert.equal(program, 'podman')
        commands.push(args)
        return state
      },
      () => commands.push('mount'),
    )
  }
  const inspect = ['machine', 'inspect', '--format', '{{.State}}', 'trame-runner']
  assert.deepEqual(commands, [
    inspect,
    inspect,
    'mount',
    ['machine', 'start', '--update-connection=false', 'trame-runner'],
  ])
  assert.throws(
    () =>
      startMacMachine(() => {
        throw Error('missing')
      }),
    /podman machine init/,
  )
})
