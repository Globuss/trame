import * as ui from '@/components/ui/notebook'
import { type ReactNode } from 'react'
import {
  SlidersHorizontal,
  ChartNoAxesCombined,
  Code2,
  Database,
  Heading,
  Table2,
  Plus,
  ChevronDown,
  FolderOpen,
  type LucideIcon,
} from 'lucide-react'
import type { CellType } from '@trame/domain'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/components/ui/tooltip'
import { types } from '@/lib/templates'
import { cn } from '@/lib/utils'
export const glyphs: Record<CellType, LucideIcon> = {
  data: Table2,
  markdown: Heading,
  parameter: SlidersHorizontal,
  sql: Database,
  chart: ChartNoAxesCombined,
  javascript: Code2,
  typescript: Code2,
  python: Code2,
}
// Les mêmes familles de teintes servent dans le sommaire et dans la cellule.
const glyphTones: Record<CellType, readonly [string, string]> = {
  markdown: ['text-muted-foreground!', 'text-sidebar-label!'],
  data: ['text-chart!', 'text-sidebar-accent!'],
  chart: ['text-chart!', 'text-sidebar-accent!'],
  parameter: ['text-warning!', 'text-sidebar-warning!'],
  python: ['text-identifier!', 'text-sidebar-code!'],
  sql: ['text-keyword!', 'text-sidebar-query!'],
  javascript: ['text-identifier!', 'text-sidebar-code!'],
  typescript: ['text-identifier!', 'text-sidebar-code!'],
}
export function Glyph({ type, inSidebar = false }: { type: CellType; inSidebar?: boolean }) {
  const Icon = glyphs[type]
  return (
    <Icon className={cn('size-4 shrink-0', glyphTones[type][inSidebar ? 1 : 0])} aria-hidden="true" />
  )
}
export function IconButton({
  label,
  onClick,
  children,
  disabled = false,
  pressed,
  expanded,
  className,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  pressed?: boolean
  expanded?: boolean
  className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          className={cn(ui.tool, className)}
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          aria-pressed={pressed}
          aria-expanded={expanded}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={5}>{label}</TooltipContent>
    </Tooltip>
  )
}
export function download(text: string, name: string, mime: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const link = document.createElement('a')
  link.download = name.replace(/[^\p{L}\p{N}_. -]/gu, '_')
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
export type InsertType = CellType | 'upload'
export function AddBlock({
  onPick,
  small = false,
}: {
  onPick: (type: InsertType) => void
  small?: boolean
}) {
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          className={
            small
              ? 'size-7.5 rounded-full border border-input bg-background p-0 text-subtle opacity-0 transition-[opacity,color,background-color,border-color] duration-150 group-hover/insert:opacity-100 focus-visible:opacity-100 hover:border-ring hover:bg-active hover:text-primary data-[state=open]:opacity-100 pointer-coarse:opacity-100 [&>svg]:size-4'
              : 'rounded-l-none border-l-0 text-subtle'
          }
          variant={small ? 'ghost' : 'outline'}
          aria-label={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
          title={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
        >
          {small ? <Plus /> : <ChevronDown />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={small ? 'center' : 'end'} className="w-52">
        {(Object.keys(types) as CellType[]).map((t) => (
          <DropdownMenuItem key={t} onSelect={() => onPick(t)}>
            <Glyph type={t} />
            {t === 'markdown' ? 'Texte (Markdown)' : t === 'parameter' ? 'Paramètre' : types[t]}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPick('upload')}>
          <FolderOpen />
          CSV, Excel ou Parquet
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (small) return menu
  return (
    <div className="inline-flex items-end [&_button:focus-visible]:z-1">
      <Button
        size="sm"
        className="rounded-r-none text-ui text-foreground [&>svg]:text-primary @max-[545px]:w-8 @max-[545px]:gap-0 @max-[545px]:px-0! @max-[545px]:text-[0px]"
        variant="outline"
        aria-label="Ajouter une cellule"
        title="Écrire ou coller du contenu"
        onClick={() => onPick('markdown')}
      >
        <Plus />
        Ajouter une cellule
      </Button>
      {menu}
    </div>
  )
}
