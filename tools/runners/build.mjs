import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { buildAnalysisProfile } from './images.mjs'

const { values } = parseArgs({
  options: { 'no-pull': { type: 'boolean' }, 'without-rust': { type: 'boolean' } },
})
const profile = buildAnalysisProfile({ noPull: values['no-pull'], rust: !values['without-rust'] })
// Profil généré séparé des éventuels profils personnalisés de l'opérateur.
const output = new URL('../../.runners.generated.local', import.meta.url)
writeFileSync(output, JSON.stringify([profile], null, 2) + '\n', { mode: 0o600 })
console.log('Profil Analyse enregistré dans .runners.generated.local')
