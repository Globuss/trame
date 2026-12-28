// TSX_TSCONFIG_PATH=apps/web/tsconfig.json node --import tsx tools/benchmark-encode.mjs
// Encodage local du corps HTTP uniquement, sans requête réseau ni moteur Podman.
import { encode } from '../apps/web/src/runners/infrastructure/encode.ts'

const profile = { id: 'analyse', version: '9'.repeat(64) }
const rows = Array.from({ length: 20_000 }, (_, i) => ({
  v: i,
  ts: 1234567880 + i,
  nom: 'Lyon',
  secteur: 'Sud-est',
  montant: i + 0.5,
  qte: 3,
}))
const inputs = Object.fromEntries(Array.from({ length: 4 }, (_, i) => ['rows' + i, rows]))
const request = { language: 'typescript', source: '1', inputs, files: {} }
const signal = new AbortController().signal

// L’écart entre deux passages du minuteur inclut l’ordonnancement de Node.
// Il donne un indice de disponibilité de la boucle, sans mesurer le rendu React.
async function measure() {
  const start = performance.now()
  let last = start
  let gap = 0
  function tick() {
    const now = performance.now()
    gap = Math.max(gap, now - last)
    last = now
  }
  const timer = setInterval(tick, 1)
  try {
    await encode(profile, request, signal)
    tick()
    return { elapsed: last - start, gap }
  } finally {
    clearInterval(timer)
  }
}

const warmup = 5
const samples = 30
const times = []
for (let i = 0; i < warmup + samples; i++) {
  const result = await measure()
  if (i >= warmup) times.push(result)
}
function stats(key) {
  const sorted = times.map((time) => time[key]).sort((a, b) => a - b)
  const percentile = (p) => Number(sorted[Math.ceil(p * samples) - 1].toFixed(3))
  return { medianMs: percentile(0.5), p95Ms: percentile(0.95) }
}
console.log({
  node: process.version,
  tables: Object.keys(inputs).length,
  rowsPerTable: rows.length,
  inputBytes: Buffer.byteLength(JSON.stringify(inputs)),
  warmup,
  samples,
  total: stats('elapsed'),
  longestTimerGap: stats('gap'),
})
