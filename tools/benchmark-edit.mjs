// Exécuter avec node --import tsx tools/benchmark-edit.mjs
// Ce test mesure le traitement d’une édition par le domaine, hors React et noyaux.
import { applyCommand, openNotebook } from '../libs/domain/src/index.ts'

const cellCount = 500
const tables = 4
const doc = JSON.stringify({
  id: 'test',
  schemaVersion: 1,
  title: 'volume',
  updatedAt: new Date().toISOString(),
  cells: Array.from({ length: cellCount }, (_, i) => ({
    id: 'c' + i,
    name: 'c' + i,
    type: i < tables ? 'data' : 'sql',
    dependsOn: i < tables ? [] : ['c0'],
    source: i < tables ? '[{"notes":"' + 'f'.repeat(1_600_000) + '"}]' : 'select * from c0',
  })),
})
let { notebook } = openNotebook(doc)
const times = []
const warmup = 5
const samples = 60
for (let i = 0; i < warmup + samples; i++) {
  const command = { type: 'update', id: 'c4', patch: { source: 'select ' + i + ' from c0' } }
  const start = performance.now()
  notebook = applyCommand(notebook, command).notebook
  times.push(performance.now() - start)
}
const sorted = times.slice(warmup).sort((a, b) => a - b)
const percentile = (p) => sorted[Math.ceil(p * samples) - 1].toFixed(3)
console.log({
  node: process.version,
  cellCount,
  bytes: Buffer.byteLength(doc),
  warmup,
  samples,
  firstMs: times[0].toFixed(3),
  medianMs: percentile(0.5),
  p95Ms: percentile(0.95),
})
