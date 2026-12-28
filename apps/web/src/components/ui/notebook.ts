// Utilitaires partagés entre les cellules, les dialogues et les panneaux du carnet.
export const muted = 'text-ui leading-relaxed text-muted-foreground'

export const formField =
  'block min-w-0 wrap-anywhere text-ui font-medium [&_input]:mt-1.5 [&_select]:mt-1.5 [&_:is(input,select)]:block [&_:is(input,select)]:min-w-0 [&_:is(input,select)]:w-full [&_:is(input,select)]:rounded-md [&_:is(input,select)]:border [&_:is(input,select)]:border-input [&_:is(input,select)]:bg-background [&_:is(input,select)]:px-2.5 [&_:is(input,select)]:py-2 [&_:is(input,select)]:font-normal [&_:is(input,select)]:text-secondary-foreground'

export const modal =
  'max-h-[92dvh] grid-cols-1 gap-4 overflow-auto overscroll-contain p-6 wrap-anywhere [&_[data-slot=dialog-title]]:text-2xl [&_[data-slot=dialog-title]]:tracking-tight [&_[data-slot=dialog-description]]:text-ui [&_[data-slot=dialog-description]]:leading-relaxed [&_[data-slot=dialog-footer]]:mt-1'

export const visualizeBtn =
  'text-xs text-primary @max-[385px]:gap-1 @max-[385px]:px-1 @max-[385px]:text-caption'

export const fileFormat =
  'flex w-full min-w-0 items-center gap-3 rounded-lg border p-3 text-left text-sm hover:bg-paper hover:border-ring/50 [&>svg]:size-5 [&>svg]:text-primary [&>svg:last-child]:ml-auto [&>svg:last-child]:size-4 [&>svg:last-child]:text-muted-foreground [&_b]:font-semibold [&_b]:text-heading [&_small]:mt-0.5 [&_small]:block [&_small]:text-xs [&_small]:text-muted-foreground'

export const inspector =
  'px-4 pb-6 text-ui wrap-anywhere [&_h2]:flex [&_h2]:h-14 [&_h2]:items-center [&_h2]:text-sm [&_h2]:font-semibold [&>div:first-child]:border-b [&>p]:my-4 [&>p]:leading-relaxed [&>p]:text-muted-foreground [&_h3]:mt-6 [&_h3]:mb-3 [&_h3]:text-xs [&_h3]:font-semibold [&_h3]:text-muted-foreground [&_mark]:rounded-sm [&_mark]:bg-highlight [&_mark]:text-inherit'

export const traceCard =
  'my-2 w-full rounded-lg bg-paper p-3 text-left font-medium leading-relaxed hover:bg-active aria-pressed:bg-active aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-ring/50 [&_small]:block [&_small]:text-xs [&_small]:font-normal [&_small]:text-muted-foreground'

// Conserver les actions SQL visibles quand le choix de version ou un filtre
// allonge le formulaire. Le dialogue lui-même reste la zone de défilement.
export const queryFooter =
  'sticky -bottom-6 z-10 -mx-6 -mb-6 border-t bg-popover px-6 py-3 [@media(max-height:420px)]:static'

export const queryFields =
  '[&_summary]:text-ui [&_summary]:font-medium [&_summary]:text-primary [&_dl]:my-2 [&_dl]:max-h-36 [&_dl]:overflow-y-auto [&_dl_div]:flex [&_dl_div]:justify-between [&_dl_div]:gap-2 [&_dl_div]:border-b [&_dl_div]:py-1 [&_dl_div]:text-xs [&_dt]:font-mono [&_dt]:wrap-anywhere [&_dd]:text-muted-foreground'

export const queryPreview =
  'max-h-52 overflow-auto rounded-lg border bg-paper px-3.5 py-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-accent-foreground'

export const plotTotal =
  'text-[1.9375rem] leading-snug font-semibold tracking-tighter wrap-anywhere @max-[545px]:text-[1.625rem]'

export const navAction =
  'flex min-h-9 w-full min-w-0 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left font-medium text-sidebar-foreground transition-colors hover:bg-sidebar-hover hover:text-background aria-pressed:bg-sidebar-active aria-pressed:text-sidebar-accent aria-[current=location]:bg-sidebar-hover aria-[current=location]:text-background [&_svg]:size-4 [&_svg]:text-sidebar-label'

export const navIcon =
  'text-sidebar-label hover:bg-sidebar-hover hover:text-background focus-visible:ring-sidebar-accent focus-visible:ring-offset-sidebar data-[state=open]:bg-sidebar-hover data-[state=open]:text-background'

export const tool =
  'text-subtle hover:bg-active hover:text-primary aria-pressed:bg-active aria-pressed:text-primary'

export const fnRow =
  'flex flex-wrap items-center justify-between gap-1 border-t px-2.5 py-1 text-xs text-muted-foreground [&>button:first-child:hover]:bg-active [&>:first-child]:flex [&>:first-child]:min-w-0 [&>:first-child]:flex-1 [&>:first-child]:basis-48 [&>:first-child]:flex-wrap [&>:first-child]:items-center [&>:first-child]:gap-x-2.5 [&>:first-child]:gap-y-1 [&>:first-child]:rounded-md [&>:first-child]:p-1.5 [&>:first-child]:text-left [&>:first-child]:wrap-anywhere [&_code]:text-primary'

export const registryItem =
  'flex w-full items-center gap-2.5 rounded-md px-2 py-2.5 text-left font-medium enabled:hover:bg-paper [&_span]:min-w-0 [&_span]:flex-1 [&_:is(small,code)]:block [&_:is(small,code)]:text-xs [&_:is(small,code)]:font-normal [&_:is(small,code)]:text-muted-foreground'

export const paramRow =
  'flex items-center justify-between gap-4 px-4 py-4 text-ui @max-[545px]:flex-wrap @max-[545px]:gap-2.5 @max-[545px]:p-3 [&>span]:font-medium [&>span]:wrap-anywhere [&_:is(input,select)]:min-w-0 [&_:is(input,select)]:max-w-full [&_:is(input:not([type=checkbox],[type=range]),select)]:min-h-9 [&_:is(input:not([type=checkbox],[type=range]),select)]:rounded-md [&_:is(input:not([type=checkbox],[type=range]),select)]:border [&_:is(input:not([type=checkbox],[type=range]),select)]:border-input [&_:is(input:not([type=checkbox],[type=range]),select)]:bg-background [&_:is(input:not([type=checkbox],[type=range]),select)]:px-2.5 [&_:is(input:not([type=checkbox],[type=range]),select)]:py-1.5 [&>input:not([type=checkbox])]:w-1/2 [&>select]:w-1/2 [&_input[type=checkbox]]:size-4 [&_:disabled]:cursor-default @max-[545px]:[&>select]:w-full @max-[545px]:[&>input[type=text]]:w-full'
