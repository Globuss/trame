import { CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { Toaster } from 'sonner'

export function Notifications() {
  return (
    <Toaster
      position="bottom-center"
      className="print:hidden"
      duration={6000}
      visibleToasts={2}
      expand
      gap={8}
      closeButton
      mobileOffset={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
      icons={{
        success: <CircleCheck role="img" aria-label="Succès" />,
        error: <CircleAlert role="img" aria-label="Erreur" />,
        warning: <TriangleAlert role="img" aria-label="Attention" />,
        info: <Info role="img" aria-label="Information" />,
        loading: <LoaderCircle className="motion-safe:animate-spin" role="img" aria-label="En cours" />,
        close: <X className="size-4" aria-hidden="true" />,
      }}
      toastOptions={{
        unstyled: true,
        closeButtonAriaLabel: 'Fermer la notification',
        classNames: {
          toast:
            'grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-xl border py-3 pr-2.5 pl-4 font-sans text-ui shadow-flyout focus-visible:ring-2 focus-visible:ring-ring data-[removed=true]:pointer-events-none',
          default: 'bg-popover text-foreground',
          success: 'border-positive/20 bg-gain-bg text-positive',
          error: 'border-negative/20 bg-loss-bg text-negative',
          warning: 'border-warning/25 bg-popover text-warning',
          info: 'border-primary/20 bg-active text-primary',
          loading: 'border-primary/20 bg-active text-primary',
          icon: 'relative col-start-1 row-start-1 size-5 [&_svg]:size-5',
          content: 'col-start-2 row-start-1 min-w-0 wrap-anywhere',
          title: 'font-medium',
          description: 'mt-1 text-cell text-subtle',
          actionButton:
            'col-start-2 justify-self-start rounded-md border border-current/25 bg-background/70 px-2.5 py-1.5 text-cell font-semibold transition-colors hover:bg-background focus-visible:ring-2 focus-visible:ring-ring',
          closeButton:
            'col-start-3 row-start-1 grid size-8 shrink-0 place-items-center rounded-md hover:bg-background/70 focus-visible:bg-background',
        },
      }}
    />
  )
}
