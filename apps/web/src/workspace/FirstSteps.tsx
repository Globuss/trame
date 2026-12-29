import { ChartNoAxesCombined, ChevronRight, FileUp, ListChecks } from 'lucide-react'
import { Button } from '@/components/ui/button'

const actions = [
  {
    type: 'upload',
    title: 'Importer un fichier',
    description: 'Tableau, base SQLite, note ou image',
    icon: FileUp,
    tone: 'text-chart',
  },
  {
    type: 'chart',
    title: 'Créer un graphique',
    description: 'Importer une table et choisir les axes',
    icon: ChartNoAxesCombined,
    tone: 'text-identifier',
  },
  {
    type: 'quality',
    title: 'Contrôler un fichier',
    description: 'Repérer les doublons ou les valeurs manquantes',
    icon: ListChecks,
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
          disabled={busy}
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
