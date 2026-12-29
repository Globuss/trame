import { strict as assert } from 'node:assert'
import { createHash, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import { MAX_RELATION_BYTES } from '@trame/execution-contract'
import { DuckLake } from '../src/lake/infrastructure/ducklake'
import type { RunnerJob } from '../src/runners/application/ports'
import { maxOutputBytes } from '../src/runners/domain/protocol'
import { Podman } from '../src/runners/infrastructure/podman'
import type { PodmanHost } from '../src/runners/infrastructure/podman-cli'

const image = 'sha256:' + 'b'.repeat(64)
const container = 'a'.repeat(64)
const profile = '/usr/share/containers/seccomp.json'
const folder = '/tmp/trame-podman-501/trame-run-Ab12de'
const file = { path: folder + '/0.parquet', name: 'ventes_2026' }
const output = {
  path: '/tmp/trame-podman-501/trame-relation-DEF456/0.parquet',
  maxBytes: MAX_RELATION_BYTES,
}
const stdin = Buffer.from('{"source":"données confidentielles"}')
const job: RunnerJob = { image, stdin, memoryMiB: 512, cpus: 0.5, timeoutMs: 5001, files: [file] }
const signal = new AbortController().signal
const error = { message: 'Échec de l’exécution locale isolée.' }

// Un client CLI par commande, sans processus, VM ou fichier du poste.
class Client extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  input: Buffer[] = []
  killed = false
  constructor(
    readonly args: string[],
    readonly env: NodeJS.ProcessEnv,
  ) {
    super()
    this.stdin.on('data', (chunk) => this.input.push(chunk))
  }
  kill(signal: 'SIGKILL') {
    this.killed = signal === 'SIGKILL'
    this.emit('close', null)
    return true
  }
  reply(data: string | Buffer, code = 0) {
    this.stdout.end(data)
    this.emit('close', code)
  }
}

class Simulator implements PodmanHost {
  platform: NodeJS.Platform = 'linux'
  uid = 501
  info = {
    os: 'linux',
    serviceIsRemote: false,
    security: { rootless: true, seccompEnabled: true, seccompProfilePath: profile },
    cgroupVersion: 'v2',
    cgroupControllers: ['cpu', 'memory', 'pids'],
  }
  socket = '/var/folders/ab/T/podman/trame-runner-api.sock'
  clients: Client[] = []
  statOverride: Record<string, Partial<Awaited<ReturnType<PodmanHost['stat']>>>> = {}
  async stat(path: string) {
    const mounted = /\.(parquet|csv|tsv)$/.test(path)
    return {
      uid: path === profile ? 0 : this.uid,
      mode: path === profile ? 0o644 : mounted ? 0o600 : 0o700,
      nlink: 1,
      isFile: () => path === profile || mounted,
      isDirectory: () => !mounted && path !== this.socket && path !== profile,
      isSocket: () => path === this.socket,
      ...this.statOverride[path],
    }
  }
  commands: Record<string, (client: Client) => void> = {
    inspect: (c) => c.reply(this.socket + '\n'),
    info: (c) => c.reply(JSON.stringify({ host: this.info })),
    create: (c) => c.reply(container + '\n'),
    start: (c) => c.reply('{"value":6}\n'),
    rm: (c) => c.reply(''),
  }
  launch(args: string[], env: NodeJS.ProcessEnv) {
    const client = new Client(args, env)
    this.clients.push(client)
    queueMicrotask(() => this.commands[args[1]](client))
    return client
  }
  get steps() {
    return this.clients.map((c) => c.args[1])
  }
}

test('Linux local, image figée, montage en lecture seule et limites explicites', async () => {
  const host = new Simulator()
  const result = await new Podman(host).execute(job, signal)
  assert.deepEqual(result, Buffer.from('{"value":6}\n'))
  assert.deepEqual(host.steps, ['info', 'create', 'start', 'rm'])
  for (const client of host.clients) {
    assert.equal(client.args[0], '--remote=false')
    assert.equal(client.args.join(' ').includes('confidentielles'), false)
    assert.equal(client.env.CONTAINER_HOST, undefined)
    assert.equal(client.env.HTTP_PROXY, undefined)
    assert.equal(client.env.OPENROUTER_API_KEY, undefined)
    assert.deepEqual(Buffer.concat(client.input), client.args[1] === 'start' ? stdin : Buffer.alloc(0))
  }
  const [, create, start, rm] = host.clients
  assert.equal(create.args.at(-1), image)
  for (const flag of [
    '--pull=never',
    '--network=none',
    '--no-hosts',
    '--http-proxy=false',
    '--unsetenv-all',
    '--log-driver=none',
    '--read-only',
    '--read-only-tmpfs=false',
    '--image-volume=ignore',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--privileged=false',
    '--rm',
    '--userns=keep-id:uid=10001,gid=10001',
    '--user=10001:10001',
    '--cgroups=enabled',
    '--memory=512m',
    '--cpus=0.5',
    '--pids-limit=64',
    '--timeout=7',
    '--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777,notmpcopyup',
  ])
    assert.ok(create.args.includes(flag), flag)
  assert.deepEqual(
    create.args.filter((a) => a.startsWith('--volume=')),
    ['--volume=' + file.path + ':/inputs/ventes_2026.parquet:ro,nodev,nosuid,noexec'],
  )
  assert.deepEqual(start.args.slice(1), [
    'start',
    '--attach',
    '--interactive',
    '--detach-keys=',
    container,
  ])
  assert.deepEqual(rm.args.slice(1), ['rm', '--force', '--ignore', '--time=0', container])
})

test('les montages CSV et TSV utilisent le suffixe du stockage privé et les mêmes restrictions', async () => {
  const host = new Simulator()
  const files = [
    { path: folder + '/0.csv', name: 'ventes' },
    { path: folder + '/1.tsv', name: 'prix' },
  ]
  await new Podman(host).execute({ ...job, files }, signal)
  assert.deepEqual(
    host.clients[1].args.filter((arg) => arg.startsWith('--volume=')),
    [
      '--volume=' + files[0].path + ':/inputs/ventes.csv:ro,nodev,nosuid,noexec',
      '--volume=' + files[1].path + ':/inputs/prix.tsv:ro,nodev,nosuid,noexec',
    ],
  )
})

test('le producteur a un seul fichier inscriptible borné en octets, le lecteur le reçoit en lecture seule', async () => {
  const host = new Simulator()
  const runner = new Podman(host)
  const request = { ...job, output: { ...output } }
  const running = runner.execute(request, signal)
  request.output.path = '/tmp/autre'
  request.output.maxBytes = Infinity
  await running
  const flags = (client: Client) =>
    client.args.filter((arg) => arg.startsWith('--volume=') || arg.startsWith('--ulimit=fsize='))
  assert.deepEqual(flags(host.clients[1]), [
    '--volume=' + file.path + ':/inputs/ventes_2026.parquet:ro,nodev,nosuid,noexec',
    '--volume=' + output.path + ':/tmp/trame-result.parquet:rw,nodev,nosuid,noexec',
    '--ulimit=fsize=536870912:536870912',
  ])
  await runner.execute({ ...job, files: [{ name: 'vue', path: output.path }] }, signal)
  assert.deepEqual(flags(host.clients[5]), [
    '--volume=' + output.path + ':/inputs/vue.parquet:ro,nodev,nosuid,noexec',
  ])
})

test('projection sur un volume DuckLake existant en lecture seule, sans clé dans le conteneur', async () => {
  const host = new Simulator()
  const lake = new DuckLake(image, host)
  const id = randomUUID()
  const volume = 'trame-lake-' + createHash('sha256').update(id).digest('hex')
  const read = { action: 'read' as const, version: 2, sql: 'SELECT prix FROM ventes', alias: 'ventes' }
  const target = { cpus: 0.5, memoryMiB: 512, timeoutMs: 5000, output }
  host.commands.volume = (c) => c.reply('')
  await assert.rejects(lake.project(id, read, target, signal), { problem: 'expired' })
  assert.deepEqual(host.steps, ['info', 'volume'])
  host.commands.volume = (c) => c.reply(volume + '\n')
  await lake.project(id, read, target, signal)
  const inspect = host.clients[3]
  assert.equal(inspect.args[2], 'ls')
  assert.ok(inspect.args.includes('name=^' + volume + '$'))
  assert.ok(inspect.args.includes('label=io.trame.storage=ducklake'))
  const create = host.clients.find((c) => c.args[1] === 'create')!
  const start = host.clients.find((c) => c.args[1] === 'start')!
  assert.deepEqual(
    create.args.filter((arg) => arg.startsWith('--volume=') || arg.startsWith('--ulimit=fsize=')),
    [
      '--volume=' + output.path + ':/tmp/trame-result.parquet:rw,nodev,nosuid,noexec',
      '--ulimit=fsize=536870912:536870912',
      '--volume=' + volume + ':/lake:ro,nodev,nosuid,noexec',
    ],
  )
  for (const arg of ['--cpus=0.5', '--memory=512m', '--timeout=6']) assert.ok(create.args.includes(arg))
  assert.deepEqual(JSON.parse(Buffer.concat(start.input).toString()), { ...read, exportRelation: true })
  assert.ok(!host.clients.some((c) => c.args.join(' ').includes(id)))
})

test('pas de sortie temporaire pour les sessions, les volumes inscriptibles ou les montages mixtes', async () => {
  const host = new Simulator()
  const runner = new Podman(host)
  const request = { ...job, output, files: [] }
  await assert.rejects(runner.open(request, signal), error)
  await assert.rejects(runner.open(request, signal, 'caller'), error)
  const volume = 'trame-lake-' + 'b'.repeat(64)
  const storage = { volume, readOnly: false }
  const pending = runner.executeLake(request, signal, storage)
  storage.readOnly = true
  await assert.rejects(pending, error)
  await assert.rejects(runner.executeLake({ ...job, output }, signal, storage), error)
  await assert.rejects(
    runner.execute({ ...request, files: [{ ...file, path: output.path }] }, signal),
    error,
  )
  for (const maxBytes of [0, -1, 11, 12.5, Number.NaN, Infinity, MAX_RELATION_BYTES + 1])
    await assert.rejects(runner.execute({ ...job, output: { ...output, maxBytes } }, signal), error)
  for (const path of [
    file.path,
    '/tmp/0.parquet',
    output.path.replace('501', '502'),
    output.path.replace('0.parquet', '1.parquet'),
    output.path.replace('0.parquet', '0.csv'),
    output.path.replace('0.parquet', './0.parquet'),
    output.path + ':rw',
  ])
    await assert.rejects(runner.execute({ ...job, output: { ...output, path } }, signal), error)
  assert.equal(host.steps.includes('create'), false)
})

test('le montage inscriptible exige un fichier ordinaire privé sans lien supplémentaire', async () => {
  for (const invalid of [{ mode: 0o644 }, { uid: 0 }, { isFile: () => false }, { nlink: 2 }]) {
    const host = new Simulator()
    host.statOverride[output.path] = invalid
    await assert.rejects(new Podman(host).execute({ ...job, output }, signal), error)
    assert.equal(host.steps.includes('create'), false)
  }
})

test('macOS, uniquement le socket Unix local de la machine dédiée, sans réétiquetage', async () => {
  const host = new Simulator()
  host.platform = 'darwin'
  host.info.serviceIsRemote = true
  const path = '/private' + file.path
  await new Podman(host).execute({ ...job, files: [{ ...file, path }] }, signal)
  assert.deepEqual(host.steps, ['inspect', 'info', 'create', 'start', 'rm'])
  assert.deepEqual(host.clients[0].args, [
    'machine',
    'inspect',
    'trame-runner',
    '--format',
    '{{.ConnectionInfo.PodmanSocket.Path}}',
  ])
  for (const c of host.clients.slice(1)) assert.equal(c.args[0], '--url=unix://' + host.socket)
  assert.ok(
    host.clients[2].args.includes(
      '--volume=' + path + ':/inputs/ventes_2026.parquet:ro,nodev,nosuid,noexec',
    ),
  )
})

test('refus des hôtes non vérifiés, y compris si execute est appelé sans ready', async () => {
  const unsafe: ((host: Simulator) => void)[] = [
    (h) => (h.platform = 'win32'),
    (h) => (h.uid = 0),
    (h) => (h.info.os = 'other'),
    (h) => (h.info.serviceIsRemote = true),
    (h) => (h.info.security.rootless = false),
    (h) => (h.info.security.seccompEnabled = false),
    (h) => (h.info.security.seccompProfilePath = ''),
    (h) => (h.statOverride[profile] = { mode: 0o666 }),
    (h) => (h.info.cgroupVersion = 'v1'),
    (h) => (h.info.cgroupControllers = ['memory', 'pids']),
    (h) => (h.commands.info = (client) => client.reply('invalid')),
    (h) => {
      h.platform = 'darwin'
      h.socket = 'ssh://example.org'
    },
    (h) => {
      h.platform = 'darwin'
      h.statOverride[h.socket] = { isSocket: () => false }
    },
    (h) => {
      h.platform = 'darwin'
      h.statOverride[h.socket] = { uid: 502 }
    },
  ]
  assert.equal(await new Podman(new Simulator()).ready(signal), true)
  for (const change of unsafe) {
    const host = new Simulator()
    change(host)
    const runner = new Podman(host)
    assert.equal(await runner.ready(signal), false)
    await assert.rejects(runner.execute(job, signal), error)
    assert.equal(host.steps.includes('create'), false)
  }
})

test('refus des références, limites et chemins hors contrat avant la création', async () => {
  for (const patch of [
    { image: 'latest' },
    { image: '--privileged' },
    { memoryMiB: -1 },
    { cpus: Infinity },
    { timeoutMs: 0 },
    { stdin: Buffer.alloc(0) },
    { files: Array(9).fill(file) },
    { files: [{ ...file, name: '../secret' }] },
    { files: [{ ...file, path: '/etc/passwd' }] },
    { files: [{ ...file, path: folder + '/8.parquet' }] },
    { files: [{ ...file, path: folder + '/8.tsv' }] },
    { files: [{ ...file, path: folder + '/0.csv.tsv' }] },
    { files: [{ ...file, path: folder + '/document.csv' }] },
    { files: [{ ...file, path: folder + '/0.csv:rw' }] },
    { files: [{ ...file, path: folder + '/../trame-run-Ab12de/0.parquet' }] },
    { files: [file, { ...file, path: folder + '/1.parquet' }] },
    { files: [file, { ...file, name: 'multiple' }] },
  ]) {
    const host = new Simulator()
    await assert.rejects(new Podman(host).execute({ ...job, ...patch }, signal), error)
    assert.equal(host.steps.includes('create'), false)
  }
  for (const invalid of [
    { [file.path]: { mode: 0o644 } },
    { [file.path]: { uid: 0 } },
    { [file.path]: { isFile: () => false } },
    { [file.path]: { nlink: 2 } },
    { [folder]: { isDirectory: () => false } },
    { '/tmp/trame-podman-501': { mode: 0o755 } },
  ]) {
    const host = new Simulator()
    Object.assign(host.statOverride, invalid)
    await assert.rejects(new Podman(host).execute(job, signal), error)
    assert.equal(host.steps.includes('create'), false)
  }
})

test('déconnexion avant, pendant la création ou pendant le calcul', async () => {
  const early = new Simulator()
  await assert.rejects(new Podman(early).execute(job, AbortSignal.abort()), error)
  assert.deepEqual(early.steps, [])
  for (const phase of ['create', 'start']) {
    const host = new Simulator()
    const controller = new AbortController()
    host.commands[phase] = () => controller.abort()
    await assert.rejects(new Podman(host).execute(job, controller.signal), error)
    const name = host.clients[1].args.find((a) => a.startsWith('--name='))!.slice(7)
    assert.match(name, /^trame-run-[a-f0-9-]{36}$/)
    assert.equal(host.clients.at(-2)?.killed, true)
    assert.equal(host.steps.at(-1), 'rm')
    assert.equal(host.clients.at(-1)?.args.at(-1), phase === 'create' ? name : container)
  }
})

test('annulation tardive, sortie non publiée et nouvelle tentative de suppression indépendante', async () => {
  const host = new Simulator()
  const controller = new AbortController()
  host.commands.rm = (client) => {
    controller.abort()
    host.commands.rm = (next) => next.reply('')
    client.reply('', 1)
  }
  await assert.rejects(new Podman(host).execute(job, controller.signal), error)
  assert.deepEqual(host.steps, ['info', 'create', 'start', 'rm', 'rm'])
  assert.ok(host.clients.slice(-2).every((c) => !c.killed && c.args.at(-1) === container))
})

test('métadonnées figées pendant le contrôle asynchrone de la cible', async () => {
  const host = new Simulator()
  const request = { ...job, files: [{ ...file }] }
  const result = new Podman(host).execute(request, signal)
  request.image = '--privileged'
  request.files[0].name = 'autre_nom'
  await result
  const args = host.clients[1].args
  assert.equal(args.at(-1), image)
  assert.ok(args.some((arg) => arg.includes('/inputs/ventes_2026.parquet:ro')))
})

test('sortie bornée en octets, même par morceaux et sans fermeture du flux', async () => {
  const host = new Simulator()
  host.commands.start = (client) => client.reply(Buffer.alloc(maxOutputBytes))
  assert.equal((await new Podman(host).execute(job, signal)).length, maxOutputBytes)
  host.commands.start = (client) => {
    client.stdout.write(Buffer.alloc(maxOutputBytes - 1))
    client.stdout.write(Buffer.from('é'))
  }
  await assert.rejects(new Podman(host).execute(job, signal), error)
  assert.equal(host.clients.at(-2)?.killed, true)
  assert.equal(host.steps.at(-1), 'rm')
})

test('échéance indépendante d’une CLI qui ne rend pas la main', async () => {
  const host = new Simulator()
  host.commands.start = () => {}
  // Les minuteurs d’AbortSignal.timeout sont non référencés, contrairement à un vrai processus enfant.
  const guard = setTimeout(() => {}, 2000)
  try {
    await assert.rejects(new Podman(host).execute({ ...job, timeoutMs: 50 }, signal), error)
    assert.equal(host.clients.at(-2)?.killed, true)
    assert.equal(host.steps.at(-1), 'rm')
  } finally {
    clearTimeout(guard)
  }
})

test('échec fermé et anonyme sur erreur du client, du flux ou de la suppression', async () => {
  for (const attempt of [
    (c: Client) => c.reply('confidentiel', 125),
    (c: Client) => c.emit('error', new Error('confidentiel')),
    (c: Client) => c.stdin.emit('error', new Error('confidentiel')),
    (c: Client) => c.reply(''),
  ]) {
    const host = new Simulator()
    host.commands.start = attempt
    await assert.rejects(new Podman(host).execute(job, signal), error)
    assert.equal(host.steps.at(-1), 'rm')
  }
  const host = new Simulator()
  host.commands.rm = (c) => c.reply('confidentiel', 1)
  await assert.rejects(new Podman(host).execute(job, signal), error)
  assert.deepEqual(host.steps.slice(-2), ['rm', 'rm'])
})

async function interactive() {
  const host = new Simulator()
  host.commands.start = () => {}
  const channel = await new Podman(host).open({ ...job, files: [] }, signal)
  return { host, channel, client: host.clients[2] }
}

test('session sans montage, deux cellules NDJSON sur le même conteneur et arrêt unique', async () => {
  const { host, channel, client } = await interactive()
  assert.deepEqual(host.steps, ['info', 'create', 'start'])
  const args = host.clients[1].args
  for (const flag of ['--network=none', '--read-only', '--log-driver=none', '--timeout=1800'])
    assert.ok(args.includes(flag))
  assert.ok(!args.some((arg) => arg.startsWith('--volume=')))
  assert.equal(client.input.length, 0)
  const firstSignal = new AbortController()
  const first = channel.request(stdin, firstSignal.signal)
  await assert.rejects(channel.request(stdin, signal), error)
  const bytes = Buffer.from('{"value":"café"}')
  client.stdout.write(bytes.subarray(0, -3))
  client.stdout.write(bytes.subarray(-3))
  client.stdout.write('\n')
  assert.deepEqual(await first, bytes)
  firstSignal.abort()
  const second = channel.request(Buffer.from('{}'), signal)
  client.stdout.write('{"value":12}\n')
  assert.equal((await second).toString(), '{"value":12}')
  assert.equal(Buffer.concat(client.input).toString(), stdin.toString() + '\n{}\n')
  assert.equal(client.stdin.writable, true)
  assert.ok(!host.clients.some((c) => c.args.join(' ').includes('confidentielles')))
  await Promise.all([channel.close(), channel.close()])
  await assert.rejects(channel.request(stdin, signal), error)
  assert.equal(client.killed, true)
  assert.deepEqual(host.steps, ['info', 'create', 'start', 'rm'])
  assert.equal(host.clients[3].args.at(-1), container)
})

test('session interrompue en cours de réponse, sortie tardive jamais réutilisée', async () => {
  const { host, channel, client } = await interactive()
  const controller = new AbortController()
  const result = channel.request(stdin, controller.signal)
  client.stdout.write('{"value":')
  controller.abort()
  await assert.rejects(result, error)
  assert.equal(client.killed, true)
  await assert.rejects(channel.request(stdin, signal), error)
  await channel.close()
  assert.deepEqual(host.steps, ['info', 'create', 'start', 'rm'])
})

test('session arrêtée sur réponse vide, doublon, dépassement ou perte du client', async () => {
  for (const fail of [
    (c: Client) => c.stdout.write('\n'),
    (c: Client) => c.stdout.write('{}\n{}\n'),
    (c: Client) => {
      c.stdout.write('{}\n')
      c.stdout.write('{}\n')
    },
    (c: Client) => {
      c.stdout.write(Buffer.alloc(maxOutputBytes))
      c.stdout.write('x')
    },
    (c: Client) => c.stdout.end('incomplet'),
    (c: Client) => c.emit('close', 125),
    (c: Client) => c.stdin.emit('error', new Error('détail confidentiel')),
  ]) {
    const { host, channel, client } = await interactive()
    const pending = channel.request(stdin, signal)
    fail(client)
    await assert.rejects(pending, error)
    await channel.close()
    assert.equal(client.killed, true)
    assert.deepEqual(host.steps.slice(3), ['rm'])
  }
})

test('refus des fichiers et des entrées multilignes, fermeture sur sortie spontanée', async () => {
  const host = new Simulator()
  await assert.rejects(new Podman(host).open(job, signal), error)
  assert.deepEqual(host.steps, [])
  const { channel, client } = await interactive()
  await assert.rejects(channel.request(Buffer.from('{}\n{}'), signal), error)
  assert.equal(client.input.length, 0)
  client.stdout.write('{}\n')
  await assert.rejects(channel.request(stdin, signal), error)
  assert.equal(client.killed, true)
  await channel.close()
})
