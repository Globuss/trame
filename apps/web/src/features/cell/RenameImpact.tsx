import { useMemo, useSyncExternalStore } from 'react'
import { isValidCellName, type Cell } from '@trame/domain'
import { isKernelLanguage } from '@trame/execution-contract'
import { referencedNames } from '@/lib/dynamic'
import type { Session } from '@/lib/session'

type Props = { cell: Cell; session: Session }

export function RenameImpact({ cell, session, name }: Props & { name: string }) {
  const next = name.trim()
  if (cell.type === 'markdown' || next === cell.name || !isValidCellName(next)) return null
  return <ReferencesToCheck cell={cell} session={session} />
}

function ReferencesToCheck({ cell, session }: Props) {
  // Les notes ne figurent pas dans le graphe. Consulter leur texte complet
  // seulement lors du renommage, puis réutiliser la liste pendant la saisie.
  const { doc } = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot)
  const names = useMemo(() => {
    const affected = doc.cells.filter((other) => {
      if (other.type === 'markdown') {
        // Markdown peut décoder un caractère échappé ou une entité dans le nom.
        if (!other.source.includes(cell.name) && !/[&\\]/.test(other.source)) return false
        return referencedNames(other.source).has(cell.name)
      }
      // Les graphiques utilisent l'identifiant et les fonctions gardent leur alias.
      return (
        isKernelLanguage(other.type) &&
        other.dependsOn.includes(cell.id) &&
        !other.bindings?.some((binding) => binding.cellId === cell.id)
      )
    })
    return affected.map((other) => other.name)
  }, [doc, cell.id, cell.name])
  if (!names.length) return null
  return (
    <p
      role="status"
      className="max-h-24 overflow-y-auto text-cell leading-relaxed wrap-anywhere text-warning motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
    >
      Les références à <code>{cell.name}</code> ne seront pas modifiées. Vérifiez{' '}
      <code>{names.join(', ')}</code>.
    </p>
  )
}
