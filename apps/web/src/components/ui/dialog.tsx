'use client'

import * as React from 'react'
import { cn, activeTrigger } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { Button } from '@/components/ui/button'

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

const AfterDismiss = React.createContext<((event: Event) => void) | null>(null)

/** Une fenêtre montée à la demande garde son parent jusqu’à la sortie native de Radix. */
function ConditionalDialog({
  children,
  onClose,
  dismissible = true,
}: {
  children: React.ReactNode
  onClose: () => void
  dismissible?: boolean
}) {
  const [open, setOpen] = React.useState(true)
  const dismissing = React.useRef(false)
  // Capturer le déclencheur avant que le champ autoFocus reçoive le focus.
  const [opener] = React.useState(activeTrigger)
  React.useLayoutEffect(
    () => () => {
      dismissing.current = false
    },
    [],
  )
  function finish(event: Event) {
    if (!dismissing.current) return
    dismissing.current = false
    if (!dismissible) {
      setOpen(true)
      return
    }
    if (!event.defaultPrevented && document.activeElement === document.body && opener?.isConnected) {
      event.preventDefault()
      opener.focus({ preventScroll: true })
    }
    onClose()
  }
  return (
    <AfterDismiss.Provider value={finish}>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && !dismissible) return
          dismissing.current = !next
          setOpen(next)
        }}
      >
        {children}
      </Dialog>
    </AfterDismiss.Provider>
  )
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-foreground/30 motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out',
        'fade-in-0 fade-out-0 data-[state=open]:animation-duration-180 data-[state=open]:ease-paper data-[state=closed]:animation-duration-120 data-[state=closed]:ease-in',
        className,
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  onCloseAutoFocus,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  const afterDismiss = React.useContext(AfterDismiss)
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          'fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-popover p-6 text-popover-foreground shadow-flyout outline-none sm:max-w-lg',
          'motion-safe:data-[state=open]:animate-in motion-safe:data-[state=closed]:animate-out fade-in-0 fade-out-0 slide-in-from-bottom-1.5 slide-out-to-bottom-1',
          'data-[state=open]:animation-duration-180 data-[state=open]:ease-paper data-[state=closed]:animation-duration-130 data-[state=closed]:ease-in data-[state=closed]:pointer-events-none!',
          className,
        )}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          afterDismiss?.(event)
        }}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close asChild>
            <Button
              data-slot="dialog-close"
              variant="ghost"
              size="icon-sm"
              className="absolute top-3 right-3 text-muted-foreground"
            >
              <XIcon />
              <span className="sr-only">Fermer</span>
            </Button>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 text-center sm:text-left', className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Fermer</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('pr-7 tracking-tight text-xl leading-tight font-semibold text-heading', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-sm text-muted-foreground', className)}
      {...props}
    />
  )
}

export {
  ConditionalDialog,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
