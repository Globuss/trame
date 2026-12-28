import { useMemo, useState } from 'react'
import { Command } from 'cmdk'
import { Search } from 'lucide-react'
import { ConditionalDialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Glyph } from '@/features/Common'
import { shortcutText } from '@/lib/shortcuts'
import { types } from '@/lib/templates'
import { paletteIndex, searchPalette, type PaletteProps } from './palette'

export function CommandPalette(props: PaletteProps) {
  const { navigation, workspace, files, add } = props
  const { appMode, close } = navigation
  const [query, setQuery] = useState('')
  const groups = useMemo(
    () => paletteIndex({ navigation, workspace, files, add }),
    [navigation, workspace, files, add],
  )
  const matches = searchPalette(groups, query)

  return (
    <ConditionalDialog onClose={close}>
      <DialogContent className="gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">Commandes du carnet</DialogTitle>
        <DialogDescription className="sr-only">
          Parcourez les résultats avec les flèches puis validez avec Entrée.
        </DialogDescription>
        <Command label="Rechercher une commande" loop shouldFilter={false} className="min-w-0 text-ui">
          <div className="flex h-14 items-center gap-3 border-b pl-4 pr-12 focus-within:border-ring">
            <Search aria-hidden="true" className="size-4 shrink-0 text-primary" />
            <Command.Input
              placeholder={appMode ? 'Rechercher une commande' : 'Commande, cellule ou carnet'}
              value={query}
              onValueChange={setQuery}
              className="h-full min-w-0 flex-1 truncate bg-transparent outline-none! placeholder:text-muted-foreground"
            />
          </div>
          <Command.List className="h-[min(55dvh,26rem)] overflow-y-auto overscroll-contain p-1.5">
            {!matches.length && (
              <p role="status" className="p-5 text-center text-subtle">
                Aucun résultat
              </p>
            )}
            {matches.map(({ heading, items }) => (
              <Command.Group
                key={heading}
                heading={heading}
                className="text-heading [&+[cmdk-group]]:mt-1 [&+[cmdk-group]]:border-t [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-2 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:text-muted-foreground"
              >
                {items.map((item) => (
                  <Command.Item
                    key={item.id}
                    value={item.id}
                    onSelect={() => {
                      close()
                      item.perform()
                    }}
                    className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 transition-colors duration-100 data-[selected=true]:bg-active data-[selected=true]:text-primary"
                  >
                    {'icon' in item ? (
                      <item.icon className="size-4 shrink-0 text-subtle" aria-hidden="true" />
                    ) : (
                      <Glyph type={item.type} />
                    )}
                    <span className="truncate">{item.title}</span>
                    {item.shortcut && (
                      <kbd className="ml-auto shrink-0 font-sans">{shortcutText(item.shortcut)}</kbd>
                    )}
                    {'type' in item && (
                      <span className="ml-auto shrink-0 text-caption tabular-nums text-subtle">
                        {types[item.type]} #{item.number}
                      </span>
                    )}
                  </Command.Item>
                ))}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
      </DialogContent>
    </ConditionalDialog>
  )
}
