import { execFileSync } from 'node:child_process'
import { devNull } from 'node:os'

// Pas de filtres du répertoire de travail, de signature, de configuration
// personnelle, de récupération distante à la demande ni de sortie brute de Git.
const env = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GIT_NO_LAZY_FETCH: '1',
  GIT_NO_REPLACE_OBJECTS: '1',
  GIT_OPTIONAL_LOCKS: '0',
}
for (const key of [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
]) {
  if (process.env[key]) env[key] = process.env[key]
}

function git(args, input) {
  return execFileSync(
    'git',
    ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', ...args],
    {
      env,
      input,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  )
}

function privatePath(path) {
  const name = path.split('/').at(-1)
  if (/^\.env(?:$|[.-])/i.test(name) && !/^\.env\.(example|sample|template|dist)$/i.test(name))
    return true
  return (
    /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|secrets)\//i.test(path) ||
    /(?:^|\/)(?:\.docker\/config\.json|\.kube\/config|\.codex\/auth\.json)$/i.test(path) ||
    /^(?:\.npmrc|\.?netrc|_netrc|\.pypirc|\.git-credentials|id_(?:dsa|rsa|ecdsa|ed25519)|(?:credentials|service[-_]?account|secrets?)[^/]*\.json|trame-registre\.json)$/i.test(
      name,
    ) ||
    /\.(?:pem|pfx|p12|p8|key|kdbx|keystore|jks)$/i.test(name)
  )
}

const signatures = [
  [
    'clé privée',
    /-----BEGIN (?:(?:(?:RSA|EC|OPENSSH|ENCRYPTED|DSA) )?PRIVATE KEY|PGP PRIVATE KEY BLOCK)-----/,
  ],
  ['identifiant cloud', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bAIza[A-Za-z0-9_-]{35}/],
  [
    'jeton de service',
    /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36}|xox[baprs]-[A-Za-z0-9-]{20,}|hf_[A-Za-z0-9]{30,}|(?:sk|rk)_live_[A-Za-z0-9]{24,}|sk-[A-Za-z0-9_-]{32,})/,
  ],
  ['jeton signé', /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{20,}/],
  [
    'identifiants dans une URL',
    /\b(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"'<>{}@:/]{1,128}:[^\s"'<>{}@/]{8,256}@/i,
  ],
  ['autorisation explicite', /\bBearer[ \t]+[A-Za-z0-9._~+/-]{28,}/i],
]

function detect(text) {
  for (const [label, pattern] of signatures) if (pattern.test(text)) return label
  // Littéraux longs et variés seulement. Les références aux variables et
  // les courts exemples factices des tests ne sont pas des clés statiques.
  const assignment =
    /\b[\w-]{0,80}(?:api[_-]?key|token|password|secret|access[_-]?key|auth[_-]?key)["']?[ \t]{0,16}[:=][ \t]{0,16}["']?([a-z0-9+_/=.-]{24,256})/gi
  for (const [, value] of text.matchAll(assignment)) {
    if (new Set(value).size >= 12 && /[a-z]/i.test(value) && /\d/.test(value))
      return 'secret littéral probable'
  }
}

// Les couples en-tête / chemin séparés par NUL préservent les noms inhabituels.
// Une copie ou un renommage doit être contrôlé même si son contenu est déjà connu.
function collect(objects, history) {
  const options = [
    '--raw',
    '-z',
    '--no-abbrev',
    '--no-ext-diff',
    '--no-textconv',
    '--no-renames',
    '--no-relative',
    '--no-color',
    '--diff-filter=ACMTUXB',
  ]
  const args = history
    ? ['log', '--all', '--root', '--full-history', '-m', '--format=', ...options, '--']
    : ['diff', '--cached', ...options, '--']
  const records = git(args).toString('utf8').split('\0')
  if (records.pop() !== '' || records.length % 2 !== 0) throw new Error()
  for (let i = 0; i < records.length; i += 2) {
    const match = /^:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]{40}|[0-9a-f]{64}) [ACMT]$/.exec(records[i])
    if (!match) throw new Error()
    const [, mode, id] = match
    if (mode === '160000') continue // Un sous-module est un autre dépôt.
    const scope = history ? 'historique' : 'index'
    if (!objects.has(id)) objects.set(id, { scope })
    if (privatePath(records[i + 1])) objects.get(id).pathScope ??= scope
  }
}

// Regrouper les lectures d’objets en bornant la mémoire. Toute erreur de
// lecture interrompt le contrôle avec un état distinct d’un résultat propre.
function inspect(objects) {
  if (!objects.size) return
  const ids = [...objects.keys()]
  const sizes = git(['cat-file', '--batch-check'], ids.join('\n') + '\n')
    .toString('ascii')
    .trimEnd()
    .split('\n')
  if (sizes.length !== ids.length) throw new Error()
  let group = [],
    size = 0
  function flush() {
    if (!group.length) return
    const data = git(['cat-file', '--batch'], group.map((item) => item.id).join('\n') + '\n')
    let cursor = 0
    for (const { id, bytes } of group) {
      const header = id + ' blob ' + bytes + '\n'
      if (data.toString('ascii', cursor, cursor + header.length) !== header) throw new Error()
      cursor += header.length
      const end = cursor + bytes
      if (data[end] !== 10) throw new Error()
      const raw = data.subarray(cursor, end)
      const encoding = raw[0] === 255 && raw[1] === 254 ? 'utf16le' : 'latin1'
      objects.get(id).finding = detect(raw.toString(encoding))
      cursor = end + 1
    }
    if (cursor !== data.length) throw new Error()
    group = []
    size = 0
  }
  for (const [index, line] of sizes.entries()) {
    const [id, type, count] = line.split(' ')
    const bytes = Number(count)
    if (
      id !== ids[index] ||
      type !== 'blob' ||
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      bytes > 32 * 1024 * 1024
    )
      throw new Error()
    if (size + bytes > 8 * 1024 * 1024 || group.length >= 512) flush()
    group.push({ id, bytes })
    size += bytes
  }
  flush()
}

function check(history) {
  const objects = new Map()
  collect(objects, false)
  if (history) {
    if (git(['rev-parse', '--is-shallow-repository']).toString().trim() !== 'false') throw new Error()
    collect(objects, true)
  }
  inspect(objects)
  let alerts = 0
  function report(scope, id, category) {
    if (++alerts <= 25) console.error(scope + ' · objet ' + id.slice(0, 12) + ' · ' + category)
  }
  for (const [id, { scope, pathScope, finding }] of objects) {
    if (pathScope) report(pathScope, id, 'chemin sensible')
    if (finding) report(scope, id, finding)
  }
  if (alerts) {
    console.error(
      alerts + (alerts === 1 ? ' alerte' : ' alertes') + ' à examiner. Aucun chemin ni extrait affiché.',
    )
    return 1
  }
  console.log(
    'Contrôle local terminé. ' +
      objects.size +
      (objects.size === 1 ? ' objet examiné' : ' objets examinés') +
      ', aucun motif détecté.',
  )
  return 0
}

const args = process.argv.slice(2)
try {
  if (args.length === 0 || (args.length === 1 && args[0] === '--history'))
    process.exitCode = check(args.length === 1)
  else {
    console.error('Commande attendue — node tools/check-secrets.mjs [--history]')
    process.exitCode = 2
  }
} catch {
  console.error(
    'Contrôle incomplet. Vérifiez le dépôt local, l’index, la profondeur de l’historique et la taille des objets (32 Mio maximum).',
  )
  process.exitCode = 2
}
