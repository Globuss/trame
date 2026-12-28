import { useId, type ReactNode, type Ref } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { inspector } from '@/components/ui/notebook'
import { IconButton } from './Common'

type Props = {
  title: string
  icon: LucideIcon
  close: () => void
  closeLabel?: string
  toolbar?: ReactNode
  bodyRef?: Ref<HTMLDivElement>
  bodyClass?: string
  children: ReactNode
}

// Une seule zone défile. L’en-tête et la navigation restent accessibles,
// sans masquer les champs qui reçoivent le focus au clavier.
export function PanelFrame({
  title,
  icon: Icon,
  close,
  closeLabel = 'Fermer le panneau',
  toolbar,
  bodyRef,
  bodyClass = inspector,
  children,
}: Props) {
  const titleId = useId()
  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="shrink-0 border-b px-4">
        <div className="flex min-h-14 items-center justify-between gap-2">
          <h2
            className="flex min-w-0 items-center gap-2 text-sm font-semibold text-heading"
            id={titleId}
          >
            <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
            {title}
          </h2>
          <IconButton label={closeLabel} onClick={close}>
            <X />
          </IconButton>
        </div>
        {toolbar && <div className="pb-3">{toolbar}</div>}
      </div>
      <div
        ref={bodyRef}
        role="region"
        aria-labelledby={titleId}
        tabIndex={0}
        className={
          'min-h-0 min-w-0 flex-1 scroll-py-2 overflow-auto overscroll-contain focus-visible:-outline-offset-2 ' +
          bodyClass
        }
      >
        {children}
      </div>
    </div>
  )
}
