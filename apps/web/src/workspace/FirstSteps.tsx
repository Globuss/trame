import { ChevronRight, Database, FileUp, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'

const actions = [
  {
    type: 'upload',
    title: 'Importer un fichier',
    description: 'Lire un tableau CSV, Excel ou Parquet',
    icon: FileUp,
    tone: 'text-chart',
  },
  {
    type: 'sql',
    title: 'Écrire une requête SQL',
    description: 'Trier et filtrer des lignes',
    icon: Database,
    tone: 'text-keyword',
  },
  {
    type: 'parameter',
    title: 'Ajouter un paramètre',
    description: 'Faire varier un seuil de calcul',
    icon: SlidersHorizontal,
    tone: 'text-positive',
  },
] as const

type Props = {
  onPick: (type: (typeof actions)[number]['type']) => void
  busy: boolean
}

export function FirstSteps({ onPick, busy }: Props) {
  return (
    <div
      role="group"
      aria-label="Premiers pas"
      className="my-5 grid grid-cols-1 gap-1 rounded-lg border bg-background p-1 @min-[960px]:grid-cols-3"
    >
      {actions.map(({ type, title, description, icon: Icon, tone }) => (
        <Button
          key={type}
          type="button"
          variant="ghost"
          aria-label={title}
          aria-description={description}
          disabled={busy && type === 'upload'}
          onClick={() => onPick(type)}
          className="group h-auto min-w-0 justify-start gap-3 py-3 text-left whitespace-normal text-heading hover:bg-active hover:text-primary"
        >
          <Icon className={tone} aria-hidden />
          <span className="min-w-0 flex-1 font-semibold">
            {title}
            <span className="mt-1 block text-caption font-normal text-muted-foreground">
              {description}
            </span>
          </span>
          <ChevronRight
            className="text-muted-foreground transition-colors group-hover:text-primary"
            aria-hidden
          />
        </Button>
      ))}
    </div>
  )
}
