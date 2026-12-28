import type { ComponentProps } from 'react'
import { FileInput, FolderOpen, LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from './button'

type Props = ComponentProps<typeof Button> & { busy?: boolean; replace?: boolean }

export function FileButton({
  busy,
  replace,
  disabled,
  children,
  size = 'sm',
  variant = 'outline',
  className,
  ...props
}: Props) {
  const Icon = busy ? LoaderCircle : replace ? FileInput : FolderOpen
  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      disabled={busy || disabled}
      aria-busy={busy}
      className={cn(
        'h-auto min-h-9 max-w-full py-1.5 wrap-anywhere whitespace-normal pointer-coarse:min-h-10',
        variant === 'outline' && 'text-primary hover:border-ring/50 hover:bg-active',
        className,
      )}
      {...props}
    >
      <Icon aria-hidden="true" className={busy ? 'motion-safe:animate-spin' : undefined} />
      {children}
    </Button>
  )
}
