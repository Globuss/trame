import { KERNEL_IDLE_MS } from '@trame/execution-contract'
import { shortcutText } from '@/lib/shortcuts'
import type { RunnerProfile } from './application/execution'

function fileLimit(mib: number) {
  return mib % 1024 === 0
    ? (mib / 1024).toLocaleString('fr-FR') + ' Gio'
    : mib.toLocaleString('fr-FR') + ' Mio'
}

export function parquetNotice(profile: RunnerProfile) {
  if (!profile.languages.includes('duckdb') || !profile.maxFileMiB)
    return 'Ce profil ne permet pas de joindre des fichiers Parquet.'
  const limit = ' Limite de ' + fileLimit(profile.maxFileMiB) + ' par calcul.'
  if (!profile.reuseParquet)
    return (
      'Chaque lecture, aperçu inclus, envoie une copie temporaire du fichier Parquet complet.' + limit
    )
  const engines = profile.capabilities?.python?.parquet
    ? 'DuckDB et pour Python Jupyter en mode reproductible'
    : 'DuckDB'
  return (
    'Le serveur reçoit le fichier Parquet complet dès l’aperçu. Il garde le dernier lot pour ' +
    engines +
    '. Les copies expirent à la fermeture du carnet ou après ' +
    KERNEL_IDLE_MS / 60_000 +
    ' minutes d’inactivité.' +
    limit
  )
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
