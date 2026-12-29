import {
  AppWindow,
  CircleHelp,
  Columns2,
  Database,
  Eye,
  FileUp,
  History,
  Network,
  NotebookText,
  Pencil,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Share2,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import type { CellType } from '@trame/domain'
import { cellLanguages } from '@trame/execution-contract'
import type { Shortcut } from '@/lib/shortcuts'
import { types } from '@/lib/templates'
import { readable } from '@/features/labels'
import type { Navigation } from './useNavigation'
import type { FileImport } from './useFileImport'
import type { Workspace } from './useWorkspace'
import type { CellCommands } from './cellCommands'

export type PaletteProps = {
  navigation: Navigation
  workspace: Workspace
  files: FileImport
  add: CellCommands['add']
}

type Item = {
  id: string
  title: string
  keywords?: string
  shortcut?: Shortcut
  perform: () => void
} & ({ icon: LucideIcon } | { type: CellType; number: number })

function actions({ navigation, workspace, files }: PaletteProps) {
  const { mode, appMode, switchView, openPanel, setOverlay } = navigation
  const {
    state: { running, interactive },
    run,
  } = workspace
  const items: Item[] = []
  if (!appMode) {
    items.push(
      {
        id: 'explore',
        title: 'Variables et fonctions',
        keywords: 'explorer données tableaux',
        icon: Database,
        perform: () => openPanel('explore'),
      },
      {
        id: 'find',
        title: 'Rechercher et remplacer',
        shortcut: 'find',
        icon: Search,
        perform: () => openPanel('find'),
      },
    )
    if (!files.busy)
      items.push({
        id: 'import',
        title: 'Importer un fichier',
        keywords: 'charger csv tsv excel json parquet lier fichier sqlite geojson markdown',
        icon: FileUp,
        perform: () => files.askImport(),
      })
    items.push(
      {
        id: 'share',
        title: 'Partager et exporter',
        shortcut: 'share',
        keywords: 'sauvegarder enregistrer json pdf',
        icon: Share2,
        perform: () => setOverlay('export'),
      },
      { id: 'new', title: 'Nouveau carnet', icon: Plus, perform: () => workspace.createNotebook() },
      {
        id: 'versions',
        title: 'Historique du carnet',
        keywords: 'versions locales sauvegardes',
        icon: History,
        perform: () => openPanel('versions'),
      },
      {
        id: 'compare',
        title: 'Comparer les résultats',
        icon: Columns2,
        perform: () => openPanel('compare'),
      },
      {
        id: 'graph',
        title: 'Dépendances',
        keywords: 'provenance',
        icon: Network,
        perform: () => openPanel('graph'),
      },
      {
        id: 'engine',
        title: 'Mode de calcul',
        icon: SlidersHorizontal,
        perform: () => openPanel('engine'),
      },
    )
  } else if (!running) {
    items.push({
      id: 'report',
      title: 'Rapport PDF',
      shortcut: 'share',
      icon: Printer,
      perform: () => setOverlay('report'),
    })
  }
  if (mode !== 'edit')
    items.push({
      id: 'edit',
      title: appMode ? 'Retour au carnet' : 'Mode Édition',
      keywords: 'édition modifier',
      icon: Pencil,
      perform: () => switchView('edit'),
    })
  if (!appMode && mode !== 'read')
    items.push({ id: 'read', title: 'Mode Lecture', icon: Eye, perform: () => switchView('read') })
  if (!appMode)
    items.push({
      id: 'app',
      title: 'Mode Application',
      icon: AppWindow,
      perform: () => switchView('app'),
    })
  if (!running && workspace.canRun) {
    if (!appMode)
      items.push({
        id: 'run',
        title: 'Tout exécuter',
        shortcut: 'run',
        icon: Play,
        perform: () => run(),
      })
    items.push({
      id: 'refresh',
      title: interactive && !appMode ? 'Relancer tous les calculs' : 'Actualiser les résultats',
      shortcut: appMode ? 'run' : 'refresh',
      icon: RefreshCw,
      perform: () => run(undefined, true),
    })
  }
  items.push({
    id: 'help',
    title: 'Guide et raccourcis',
    keywords: 'aide clavier',
    icon: CircleHelp,
    perform: () => setOverlay('help'),
  })
  return items
}

function normalize(text: string) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/_/g, ' ')
}

function group(heading: string, items: Item[], limit = items.length) {
  return {
    heading,
    limit,
    items: items.map((item) => ({
      ...item,
      search: normalize(item.title + ' ' + (item.keywords ?? '')),
    })),
  }
}

// Index éphémère, limité aux libellés. Les sources et les résultats restent hors de la recherche.
export function paletteIndex(props: PaletteProps) {
  const {
    navigation,
    workspace: {
      state: { doc },
      books,
      session,
      change,
    },
  } = props
  const groups = [group('Commandes', actions(props))]
  if (navigation.appMode) return groups
  groups.push(
    group(
      'Cellules',
      doc.cells.flatMap(({ name, id, type }, index) =>
        navigation.reading && props.workspace.blocks.has(id)
          ? []
          : [
              {
                id: 'cell-' + id,
                title: readable(name),
                type,
                number: index + 1,
                keywords: name + ' ' + types[type] + ' #' + (index + 1),
                perform: () => navigation.jump(id),
              },
            ],
      ),
      12,
    ),
    group(
      'Carnets',
      books
        .filter((book) => book !== session)
        .map((book) => ({
          id: 'book-' + book.snapshot().doc.id,
          title: book.snapshot().doc.title,
          icon: NotebookText,
          perform: () => change(book),
        })),
      6,
    ),
  )
  if (navigation.mode === 'edit' && !props.workspace.state.running) {
    groups.push(
      group(
        'Ajouter une cellule',
        cellLanguages.map((type) => ({
          id: 'insert-' + type,
          title: types[type],
          keywords: 'ajouter cellule ' + type,
          icon: Plus,
          perform: () => props.add(type, doc.cells.length),
        })),
      ),
    )
  }
  return groups
}

export function searchPalette(groups: ReturnType<typeof paletteIndex>, query: string) {
  const terms = normalize(query).trim().split(/\s+/)
  return groups
    .map(({ heading, items, limit }) => ({
      heading,
      items: items.filter((item) => terms.every((term) => item.search.includes(term))).slice(0, limit),
    }))
    .filter((group) => group.items.length > 0)
}
