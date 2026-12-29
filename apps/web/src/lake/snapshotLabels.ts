import type { LakeSnapshot } from '@trame/execution-contract'
import { tableNumber } from '@/lib/numbers'

const date = new Intl.DateTimeFormat('fr-FR', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

export function snapshotLabel(version: number, snapshots?: readonly LakeSnapshot[], current = false) {
  const title = 'Version ' + version + (current ? ' (dernière)' : '')
  const info = snapshots?.find((item) => item.version === version)
  if (!info) return title
  const { at, changed } = info
  const operation =
    changed === undefined
      ? version === 1
        ? ', import'
        : ''
      : ', ' + tableNumber(changed) + (changed === 1 ? ' ligne modifiée' : ' lignes modifiées')
  return title + ' du ' + date.format(new Date(at)) + operation
}
