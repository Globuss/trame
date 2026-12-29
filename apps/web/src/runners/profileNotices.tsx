import { KERNEL_IDLE_MS, type LinkedFileFormat } from '@trame/execution-contract'
import type { Cell } from '@trame/domain'
import { callsPython, callsRust, labels, needsPythonView } from './application/capabilities'
import { shortcutText } from '@/lib/shortcuts'
import type { RunnerProfile } from './application/execution'

function fileLimit(mib: number) {
  return mib % 1024 === 0
    ? (mib / 1024).toLocaleString('fr-FR') + ' Gio'
    : mib.toLocaleString('fr-FR') + ' Mio'
}

export function linkedFileNotice(profile: RunnerProfile, format?: LinkedFileFormat) {
  const csv = format === 'csv' || format === 'tsv'
  if (csv && !profile.csvFiles)
    return 'Ce profil ne lit pas les CSV et TSV liés. Utilisez le navigateur ou un profil Podman à jour.'
  const label = csv
    ? format.toUpperCase()
    : format === 'parquet' || !profile.csvFiles
      ? 'Parquet'
      : 'lié'
  if (!profile.languages.includes('duckdb') || !profile.maxFileMiB)
    return 'Ce profil ne permet pas de joindre des fichiers.'
  const limit = ' Limite de ' + fileLimit(profile.maxFileMiB) + ' par calcul.'
  if (!profile.reuseParquet)
    return (
      'Chaque lecture, aperçu inclus, envoie une copie temporaire du fichier ' +
      label +
      ' complet.' +
      limit
    )
  const engines = profile.capabilities?.python?.parquet
    ? 'DuckDB et pour Python Jupyter en mode reproductible'
    : 'DuckDB'
  return (
    'Le serveur reçoit le fichier ' +
    label +
    ' complet dès l’aperçu. Il garde le dernier lot pour ' +
    engines +
    '. Les copies expirent à la fermeture du carnet ou après ' +
    KERNEL_IDLE_MS / 60_000 +
    ' minutes d’inactivité.' +
    limit
  )
}

export function functionNotice(profile: RunnerProfile) {
  const sources = [
    profile.pythonFunctions && (profile.pythonSessionFunctions ? 'Python' : 'Python autonomes'),
    profile.rustFunctions && 'Rust',
  ].filter(Boolean)
  if (!sources.length) return ''
  const callers = profile.languages
    .filter((language) => language === 'javascript' || language === 'typescript')
    .map((language) => labels[language])
  return (
    'En ' + callers.join(' et ') + ', vous pouvez appeler les fonctions ' + sources.join(' et ') + '.'
  )
}

export function pythonNotice(profile: RunnerProfile) {
  const copy =
    'En mode reproductible, le moteur d’appel reçoit le code complet de la cellule Python liée.'
  return profile.pythonSessionFunctions
    ? copy +
        ' En mode interactif, la fonction s’exécute dans la session Python et peut en modifier les variables.'
    : 'Si vous liez une fonction Python, le moteur d’appel reçoit le code complet de sa cellule, sans ses résultats ni sa mémoire.'
}

export function unavailableNotice(cells: Cell[], profiles: RunnerProfile[]) {
  if (needsPythonView(cells) && !profiles.some((profile) => profile.materializeViews))
    return 'Pour lire une vue complète dans Python, reconstruisez les images du profil Analyse ou Jupyter puis redémarrez Trame.'
  if (cells.some(callsPython) && !profiles.some((profile) => profile.pythonFunctions))
    return 'Aucun profil ne permet les appels Python. Reconstruisez les images Podman puis redémarrez Trame.'
  if (cells.some(callsRust) && !profiles.some((profile) => profile.rustFunctions))
    return profiles.some((profile) => profile.languages.includes('rust'))
      ? 'Ce serveur exécute Rust, mais aucun profil ne permet d’appeler ses fonctions depuis JavaScript ou TypeScript. Vérifiez le serveur ouvert ou redémarrez Trame avec les profils à jour.'
      : 'Aucun profil de ce serveur ne propose Rust. Activez un profil avec Rust et les appels de fonctions depuis JavaScript ou TypeScript.'
  return 'Aucun profil ne couvre ce calcul et ses entrées. Vérifiez les langages disponibles sur le serveur.'
}

export function KernelHelpNotice({ profile }: { profile: RunnerProfile }) {
  if (!profile.languages.some((language) => profile.capabilities?.[language]?.completion)) return null
  return (
    <p>
      En mode interactif, le moteur actif reçoit le nom à compléter pour les suggestions et l’aide
      uniquement sur demande avec <kbd>{shortcutText('completion')}</kbd>.
    </p>
  )
}
