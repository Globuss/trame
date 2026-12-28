import { writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { buildAnalysisProfile, buildJupyterProfile } from './images.mjs'

const { values } = parseArgs({
  options: {
    'no-pull': { type: 'boolean' },
    'without-rust': { type: 'boolean' },
    jupyter: { type: 'boolean' },
  },
})
const profile = buildAnalysisProfile({ noPull: values['no-pull'], rust: !values['without-rust'] })
const profiles = [profile]
if (values.jupyter) profiles.push(buildJupyterProfile(profile, values['no-pull']))
// Profil généré séparé des éventuels profils personnalisés de l'opérateur.
const output = new URL('../../.runners.generated.local', import.meta.url)
writeFileSync(output, JSON.stringify(profiles, null, 2) + '\n', { mode: 0o600 })
console.log(
  'Environnements disponibles dans .runners.generated.local',
  profiles.map((p) => p.label).join(', '),
)
