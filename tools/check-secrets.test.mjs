import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { devNull, tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { test } from 'node:test'

const checker = join(import.meta.dirname, 'check-secrets.mjs')
const fakeToken = () => ['gh', 'p', '_', randomBytes(18).toString('hex')].join('')

function temporaryRepo(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'trame-check-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  assert.ok(relative(join(import.meta.dirname, '..'), cwd).startsWith('..'))
  // Aucune identité, configuration, clé de signature ou variable Git du poste.
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    HOME: cwd,
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
  }
  function git(...args) {
    const { status } = spawnSync('git', args, { cwd, env, stdio: 'ignore', timeout: 10000 })
    assert.equal(status, 0, 'Échec Git dans le dépôt fictif.')
  }
  git('init', '--quiet', '--template=', '--initial-branch=main')
  function write(name, text) {
    const path = join(cwd, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  function stage(name, text) {
    write(name, text)
    git('add', '--', name)
  }
  function check(args = [], vars = {}) {
    const { stdout, stderr, status } = spawnSync(process.execPath, [checker, ...args], {
      cwd,
      env: { ...env, ...vars },
      encoding: 'utf8',
      timeout: 10000,
    })
    const output = stdout + stderr
    assert.ok(!output.includes(cwd), 'Le dossier local ne doit jamais être affiché.')
    return { output, status }
  }
  return { git, write, stage, check, index: () => readFileSync(join(cwd, '.git/index')) }
}

test('lit le contenu de l’index sans modifier Git ni imprimer de chemin ou de contenu', (t) => {
  const { write, stage, check, index } = temporaryRepo(t)
  const path = 'espace-confidentiel/nom personnel\nà masquer.txt'
  const value = fakeToken()
  const key = 'IDENTIFIANT_PRIVE'
  stage(path, key + '=' + value)
  write(path, 'Version corrigée hors index.')
  const before = index()
  const { status, output } = check()
  assert.equal(status, 1)
  assert.ok(output.includes('index · objet') && output.includes('jeton de service'))
  for (const hidden of [value, key, 'espace-confidentiel', 'nom personnel', 'à masquer'])
    assert.ok(!output.includes(hidden))
  assert.ok(before.equals(index()))
  stage(path, 'Version corrigée.')
  write(path, value)
  write('autre.txt', value)
  assert.equal(check().status, 0)
})

test('traite les copies et renommages sensibles même si leur contenu est identique', (t) => {
  const { git, stage, check } = temporaryRepo(t)
  const text = 'CONFIG_EXEMPLE='
  stage('.env.example', text)
  stage('documentation.md', text)
  assert.equal(check().status, 0)
  git('commit', '-qm', 'Initial')
  const target = '.env.confidentiel'
  git('mv', 'documentation.md', target)
  stage('autre/credentials-projet.json', text)
  const { status, output } = check()
  assert.equal(status, 1)
  assert.ok(output.includes('chemin sensible'))
  assert.ok(!output.includes(target) && !output.includes('credentials-projet'))
  git('commit', '-qm', 'Renommage')
  git('rm', '-q', target, 'autre/credentials-projet.json')
  git('commit', '-qm', 'Retrait')
  assert.equal(check().status, 0)
  assert.equal(check(['--history']).status, 1)
})

test('retrouve une valeur supprimée sur une autre branche et contrôle aussi les nouveaux fichiers préparés', (t) => {
  const { git, stage, check } = temporaryRepo(t)
  stage('base.md', 'Démonstration')
  git('commit', '-qm', 'Initial')
  git('checkout', '-qb', 'autre')
  const token = fakeToken()
  stage('ancien.txt', token)
  git('commit', '-qm', 'Ajout')
  git('rm', '-q', 'ancien.txt')
  git('commit', '-qm', 'Retrait')
  git('checkout', '-q', 'main')
  assert.equal(check().status, 0)
  stage('local.p12', 'fixture')
  const { status, output } = check(['--history'])
  assert.equal(status, 1)
  assert.ok(output.includes('historique · objet') && output.includes('index · objet'))
  assert.ok(!output.includes('ancien.txt') && !output.includes(token) && !output.includes('local.p12'))
})

test('reconnaît plusieurs familles de secrets dynamiques sans divulguer les noms des variables', (t) => {
  const { stage, check } = temporaryRepo(t)
  const literal = 'ABC123abc456DEF789def' + randomBytes(10).toString('hex')
  const privateKey = ['-----BEGIN', 'OPENSSH', 'PRIVATE KEY-----'].join(' ')
  const cloud = ['A', 'KIA', randomBytes(8).toString('hex').toUpperCase()].join('')
  const entries = [
    privateKey,
    cloud,
    'SECRET_INTERNE_API_KEY="' + literal + '"',
    ['https://exemple', literal + '@example.invalid/'].join(':'),
    ['s', 'k', '-or-v1-', randomBytes(32).toString('hex')].join(''),
    ['Bearer', randomBytes(18).toString('hex')].join(' '),
  ]
  entries.forEach((value, i) => stage('source' + i + '.txt', value))
  const { status, output } = check()
  assert.equal(status, 1)
  assert.equal(output.split('index · objet').length - 1, entries.length)
  for (const secret of [...entries, literal, 'SECRET_INTERNE_API_KEY'])
    assert.ok(!output.includes(secret))
})

test('ne signale pas ses propres motifs, les exemples courts ni les références à des variables', (t) => {
  const { stage, check } = temporaryRepo(t)
  stage('check-secrets.mjs', readFileSync(checker))
  stage('check-secrets.test.mjs', readFileSync(import.meta.filename))
  stage('.env.example', 'OPENROUTER_API_KEY=')
  stage(
    'samples.test.ts',
    [
      "const env = {OPENROUTER_API_KEY:'test-secret'}",
      "const authentication = 'Bearer test-secret'",
      'const key = process.env.OPENROUTER_API_KEY',
    ].join('\n'),
  )
  stage('exemples/ventes.csv', 'id;prix\n12;20')
  assert.equal(check(['--history']).status, 0)
})

test('distingue un échec technique et ne relaie jamais le diagnostic brut de Git', (t) => {
  const { write, check } = temporaryRepo(t)
  const name = 'index-endommage-prive'
  write(name, 'contenu corrompu')
  for (const result of [check([name]), check([], { GIT_INDEX_FILE: name })]) {
    assert.equal(result.status, 2)
    assert.ok(!result.output.includes(name))
    assert.ok(!result.output.includes('contenu corrompu'))
  }
})
