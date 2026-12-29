import { ariaShortcut, shortcutText, type Shortcut } from '@/lib/shortcuts'
import * as ui from '@/components/ui/notebook'
import { type ReactNode } from 'react'
import {
  SlidersHorizontal,
  ChartNoAxesCombined,
  ListChecks,
  Code2,
  Database,
  Heading,
  Table2,
  Plus,
  ChevronDown,
  FileUp,
  type LucideIcon,
} from 'lucide-react'
import type { CellType } from '@trame/domain'
import { isKernelLanguage, supportsBrowser } from '@trame/execution-contract'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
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
  quality: ListChecks,
  javascript: Code2,
  typescript: Code2,
  rust: Code2,
  r: Code2,
  python: Code2,
}
// Les mêmes familles de teintes servent dans le sommaire et dans la cellule.
const glyphTones: Record<CellType, readonly [string, string]> = {
  markdown: ['text-muted-foreground!', 'text-sidebar-label!'],
  data: ['text-chart!', 'text-sidebar-accent!'],
  chart: ['text-chart!', 'text-sidebar-accent!'],
  quality: ['text-chart!', 'text-sidebar-accent!'],
  parameter: ['text-warning!', 'text-sidebar-warning!'],
  python: ['text-identifier!', 'text-sidebar-code!'],
  sql: ['text-keyword!', 'text-sidebar-query!'],
  javascript: ['text-identifier!', 'text-sidebar-code!'],
  typescript: ['text-identifier!', 'text-sidebar-code!'],
  rust: ['text-identifier!', 'text-sidebar-code!'],
  r: ['text-identifier!', 'text-sidebar-code!'],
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
  shortcut,
  expanded,
  className,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  disabled?: boolean
  shortcut?: Shortcut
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
          aria-keyshortcuts={shortcut && ariaShortcut(shortcut)}
          aria-pressed={pressed}
          aria-expanded={expanded}
          onClick={onClick}
          disabled={disabled}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={5}>
        {label}
        {shortcut && <kbd className="ml-2 font-sans opacity-85">{shortcutText(shortcut)}</kbd>}
      </TooltipContent>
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
const insertionLabels = { ...types, markdown: 'Texte', data: 'Tableau d’exemple' }

export function AddBlock({
  onPick,
  small = false,
}: {
  onPick: (type: InsertType) => void
  small?: boolean
}) {
  const choice = (type: CellType) => (
    <DropdownMenuItem onSelect={() => onPick(type)}>
      <Glyph type={type} />
      {insertionLabels[type]}
      {isKernelLanguage(type) && !supportsBrowser(type) && (
        <span className="ml-auto text-caption text-muted-foreground">Podman</span>
      )}
    </DropdownMenuItem>
  )
  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          className={
            small
              ? 'size-7.5 rounded-full border border-input bg-background p-0 text-subtle opacity-0 transition-[opacity,color,background-color,border-color] duration-150 group-hover/insert:opacity-100 focus-visible:opacity-100 hover:border-ring hover:bg-active hover:text-primary data-[state=open]:opacity-100 pointer-coarse:opacity-100 [&>svg]:size-4'
              : 'size-8.5 rounded-lg rounded-l-none border-l-0 border-border text-subtle @max-[545px]:rounded-lg @max-[545px]:border-l @max-[545px]:text-primary hover:bg-active hover:text-primary'
          }
          variant={small ? 'ghost' : 'outline'}
          aria-label={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
          title={small ? 'Insérer une cellule ici' : 'Choisir le type de cellule'}
        >
          {small ? (
            <Plus />
          ) : (
            <>
              <Plus className="@min-[545px]:hidden" />
              <ChevronDown className="@max-[545px]:hidden" />
            </>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={small ? 'center' : 'end'} className="w-52">
        <DropdownMenuGroup aria-label="Contenu et analyse">
          <DropdownMenuLabel>Contenu et analyse</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => onPick('upload')}>
            <FileUp className="text-chart" />
            Importer un fichier
          </DropdownMenuItem>
          {choice('markdown')}
          {choice('chart')}
          {choice('quality')}
          {choice('parameter')}
          {choice('data')}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup aria-label="Code">
          <DropdownMenuLabel>Code</DropdownMenuLabel>
          {choice('sql')}
          {choice('python')}
          {choice('javascript')}
          {choice('typescript')}
          {choice('rust')}
          {choice('r')}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  if (small) return menu
  return (
    <div className="inline-flex shrink-0 items-center [&_button:focus-visible]:z-1">
      <Button
        type="button"
        size="sm"
        className="h-8.5 rounded-lg rounded-r-none border-border text-heading @max-[545px]:hidden hover:bg-active hover:text-primary [&>svg]:text-primary"
        variant="outline"
        aria-label="Ajouter une cellule"
        title="Écrire ou coller du contenu"
        onClick={() => onPick('markdown')}
      >
        <Plus />
        Ajouter
      </Button>
      {menu}
    </div>
  )
}
