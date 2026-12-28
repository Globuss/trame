import * as ui from '@/components/ui/notebook'
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, Fragment } from 'react'
import {
  Share2,
  Printer,
  AppWindow,
  Check,
  Columns2,
  GripVertical,
  History,
  Network,
  RefreshCw,
  Search,
  SlidersHorizontal,
  ChevronRight,
  CircleHelp,
  Clock3,
  Copy,
  Database,
  Ellipsis,
  Eye,
  FileText,
  FileUp,
  Layers3,
  LoaderCircle,
  NotebookText,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  Redo2,
  ShieldCheck,
  MessageSquareText,
  Square,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  openNotebook,
  affectedCells,
  defaultParameter,
  type CellType,
  type Cell,
  type Notebook,
} from '@trame/domain'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import { blank, examples, makeCell, freshName, suggestChart, types } from '@/lib/templates'
import { importJupyter } from '@/lib/jupyter'
import { ApplicationForm } from './features/ApplicationForm'
import { Sharing } from './features/Sharing'
import { Report } from './features/Report'
import { Versions, DraftStatus, useDrafts } from './features/Versions'
import { QueryDialog } from './features/QueryDialog'
import { Explorer } from './features/Explorer'
import { ToolsPanel, type ExtraPanel } from './features/ToolsPanel'
import { Session, asError } from '@/lib/session'
import { readTables, asTable } from '@/lib/tabular'
import { schemaChanges } from '@/lib/sql-query'
import { CellView } from './features/CellView'
import { AddBlock, IconButton, Glyph, type InsertType } from './features/Common'
import { Assistant } from './features/Assistant'
import { Help, Inspector, NameDialog, Modal, ImportDialog } from './features/Panels'

type UploadTarget = { index: number; replace?: string }
type Overlay =
  | 'new'
  | 'rename'
  | 'help'
  | 'privacy'
  | 'export'
  | 'report'
  | 'import'
  | { query: Cell; rows: Record<string, unknown>[] }
  | { title: string; description: string; confirm: string; action: () => void; danger?: boolean }
  | { tables: Awaited<ReturnType<typeof readTables>>; target: UploadTarget; skipped: string[] }
type Drawer = { type: 'ai' | 'journal' | 'trace' | 'versions' | 'explore' | ExtraPanel; id?: string }
const views = {
  edit: { title: 'Édition', icon: Pencil },
  read: { title: 'Lecture', icon: Eye },
  app: { title: 'Application', icon: AppWindow },
}
const failed = (e: unknown) => toast.error(asError(e))
const mobile = () => window.matchMedia('(max-width: 860px)').matches
function isJsonTable(text: string) {
  try {
    return !!asTable(JSON.parse(text))
  } catch {
    return false
  }
}
const outputName = (type: CellType) =>
  (
    ({
      markdown: 'note',
      data: 'donnees',
      parameter: 'parametre',
      chart: 'graphique',
      sql: 'requete',
    }) as Partial<Record<CellType, string>>
  )[type] ?? type
const isNewNote = (c: Cell) => c.type === 'markdown' && /^note(?:_\d+)?$/.test(c.name)
function App() {
  const [books, setBooks] = useState(() => examples().map((doc) => new Session(doc, true)))
  const drafts = useDrafts(books)
  const [session, select] = useState(books[0])
  const state = useSyncExternalStore(session.subscribe, session.snapshot)
  const { doc, running } = state
  const documentStatus = state.localVersion
    ? 'Version locale'
    : state.example
      ? 'Données fictives'
      : state.dirty
        ? 'Non exporté'
        : 'Fichier local'
  const missing = doc.cells.filter(
    (c) => c.type === 'data' && !c.source.trim() && !session.hasFile(c.id),
  )
  const [side, toggleSide] = useState(!mobile())
  const [mode, setMode] = useState<keyof typeof views>('edit')
  const reading = mode !== 'edit'
  const appMode = mode === 'app'
  const ViewIcon = views[mode].icon
  const drag = useRef<string | undefined>(undefined)
  const [position, setPosition] = useState<number>()
  const [dropping, showDrop] = useState(false)
  const [panel, setPanel] = useState<Drawer>()
  const [overlay, setOverlay] = useState<Overlay>()
  const [focus, setFocus] = useState<string>()
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const importTo = useRef<UploadTarget>({ index: 0 })
  const notebook = useRef<HTMLDivElement>(null)
  const untrusted = useRef(new Set<Session>())
  const applicationFiles = useRef(new WeakSet<Session>())
  const [active, setActive] = useState('')
  const close = () => setOverlay(undefined)
  const safe = (action: () => void) => {
    try {
      action()
    } catch (e) {
      failed(e)
    }
  }
  const jump = (id: string) => {
    if (mobile()) toggleSide(false)
    if (window.matchMedia('(max-width: 1180px)').matches) setPanel(undefined)
    setActive(id)
    requestAnimationFrame(() =>
      document.getElementById('cell-' + id)?.scrollIntoView({ block: 'start' }),
    )
  }
  function change(next: Session) {
    if (next !== session) session.release()
    select(next)
    setPanel(undefined)
    setActive('')
    setFocus(undefined)
    setMode(applicationFiles.current.has(next) ? 'app' : 'edit')
    close()
    if (mobile() || applicationFiles.current.has(next)) toggleSide(false)
    if (notebook.current) notebook.current.scrollTop = 0
  }
  function addNotebook(d: Notebook, imported = false, copy = false) {
    const s = new Session({ ...d, id: crypto.randomUUID() })
    if (imported) {
      untrusted.current.add(s)
      if (!copy) s.markImported()
    }
    setBooks((prev) => [s, ...prev])
    change(s)
    return s
  }
  function run(id?: string, refresh = false) {
    if (!id && missing.length) {
      jump(missing[0].id)
      toast.error('Chargez les données de « ' + missing[0].name + ' » avant de lancer tous les calculs.')
      return
    }
    const go = () => {
      untrusted.current.delete(session)
      ;(refresh ? session.refresh() : session.run(id)).catch(failed)
    }
    if (untrusted.current.has(session)) {
      setOverlay({
        title: 'Faire confiance à ce carnet ?',
        description:
          'Lisez ses cellules avant de continuer. Les moteurs locaux ne constituent pas une isolation suffisante pour du code hostile. Autorisez seulement un carnet de confiance.',
        confirm: 'Je fais confiance à ce carnet',
        action: go,
      })
    } else go()
  }
  function askDelete(s: Session) {
    const title = s.snapshot().doc.title
    setOverlay({
      title: 'Supprimer « ' + title + ' » ?',
      description:
        'Le carnet et ses résultats seront retirés de la session. Les brouillons, les versions locales et les fichiers déjà exportés resteront disponibles.',
      confirm: 'Supprimer',
      danger: true,
      action: () => {
        s.release()
        untrusted.current.delete(s)
        const list = books.filter((b) => b !== s)
        if (!list.length) list.push(new Session(blank()))
        setBooks(list)
        if (s === session) change(list[0])
      },
    })
  }
  function askClear() {
    setOverlay({
      title: 'Effacer les résultats ?',
      description:
        'Les résultats, leurs versions, le journal et les actions annulables seront effacés. Les fichiers Parquet seront détachés. Les données intégrées resteront dans le carnet.',
      confirm: 'Effacer',
      action: () => session.clear(),
    })
  }
  function askImport(target: UploadTarget = { index: doc.cells.length }) {
    importTo.current = target
    setOverlay('import')
  }
  function chooseFile() {
    const target = importTo.current
    if (!input.current) return
    const previous = doc.cells.find((c) => c.id === target.replace)
    input.current.accept = previous?.parquet
      ? '.parquet'
      : previous?.type === 'data'
        ? '.csv,.xlsx'
        : '.json,.ipynb,.csv,.xlsx,.parquet'
    input.current.click()
  }
  function insert(cell: Cell, index: number) {
    session.dispatch({ type: 'insert', cell, index })
    setFocus(cell.id)
    setMode('edit')
    jump(cell.id)
  }
  function useCallable(cell: Cell, name: string) {
    safe(() => {
      const caller = makeCell('typescript', freshName(doc, 'appel_' + name), name + '()', [cell.id])
      caller.bindings = [{ cellId: cell.id, name, alias: name }]
      insert(caller, doc.cells.indexOf(cell) + 1)
    })
  }
  function queryTable(cell: Cell) {
    const output = state.results[cell.id]
    const rows = asTable(output?.value)
    if (running || !rows?.length || output.error || output.stale) {
      toast.error('Actualisez le tableau avant de l’interroger.')
      return
    }
    setOverlay({ query: cell, rows })
  }
  function createQuery(
    table: Cell,
    source: string,
    execute: boolean,
    engine: NonNullable<Cell['engine']>,
  ) {
    const cell = makeCell('sql', freshName(doc, 'requete_' + table.name), source, [table.id])
    cell.engine = engine
    insert(cell, doc.cells.findIndex((c) => c.id === table.id) + 1)
    close()
    if (execute) run(cell.id)
  }
  function loadRows(
    t: Awaited<ReturnType<typeof readTables>>[number],
    target: UploadTarget,
    confirmed = false,
  ) {
    const source = JSON.stringify(t.rows)
    const activeDoc = session.snapshot().doc
    const first = activeDoc.cells[0]
    let id =
      target.replace ??
      (activeDoc.cells.length === 1 && isNewNote(first) && !first.source ? first.id : undefined)
    const tableName = freshName(activeDoc, t.name.replace(/\.(csv|xlsx)$/i, ''))
    if (id) {
      const current = session.snapshot().doc.cells.find((c) => c.id === id)
      if (current?.type === 'data') {
        if (
          !confirmed &&
          activeDoc.cells.some((c) => c.dependsOn.includes(current.id)) &&
          isJsonTable(current.source)
        ) {
          const changes = schemaChanges(JSON.parse(current.source), t.rows)
          if (changes.length) {
            const details = changes.slice(0, 4).join(', ') + (changes.length > 4 ? '…' : '.')
            setOverlay({
              title: 'Les colonnes ont changé',
              description:
                'Les calculs liés à « ' +
                current.name +
                ' » peuvent échouer ou donner un autre résultat. ' +
                details,
              confirm: 'Remplacer quand même',
              action: () => loadRows(t, target, true),
            })
            return
          }
        }
        session.dispatch({ type: 'update', id, patch: { source } })
      } else
        session.dispatch({
          type: 'convert',
          id,
          to: 'data',
          source,
          dependsOn: [],
          name: current && isNewNote(current) ? tableName : undefined,
        })
    } else {
      const data = makeCell('data', tableName, source)
      insert(data, Math.min(activeDoc.cells.length, target.index))
      id = data.id
    }
    void session.run(id).catch(failed)
    toast.success(t.rows.length === 1 ? '1 ligne importée' : t.rows.length + ' lignes importées')
    jump(id)
    close()
  }
  async function importFile(file: File) {
    const target = importTo.current
    setBusy(true)
    try {
      const previous = doc.cells.find((c) => c.id === target.replace)
      if (previous?.parquet || /\.parquet$/i.test(file.name)) {
        if (previous?.type === 'data' && !previous.parquet)
          throw new Error(
            'Importez le fichier Parquet dans une nouvelle cellule pour conserver les liaisons existantes.',
          )
        const first = doc.cells[0]
        const empty =
          previous ?? (doc.cells.length === 1 && isNewNote(first) && !first.source ? first : undefined)
        const name = freshName(doc, 'table_parquet')
        const source = empty?.parquet ? empty : makeCell('data', name, '')
        const cell: Cell = { ...source, id: empty?.id ?? source.id, parquet: true }
        if (await session.attachParquet(cell, file, Math.min(doc.cells.length, target.index))) {
          close()
          jump(cell.id)
          toast.success('Fichier Parquet lié à cet onglet. Seul un aperçu est affiché.')
        }
        return
      }
      if (/\.ipynb$/i.test(file.name) && !target.replace) {
        if (file.size > 16 * 1024 * 1024) throw new Error('Ce carnet Jupyter dépasse 16 Mio.')
        const { doc, warnings } = importJupyter(await file.text(), file.name)
        addNotebook(doc, true)
        if (warnings.length)
          setOverlay({
            title: 'Carnet Jupyter importé',
            description: warnings.join(' '),
            confirm: 'Compris',
            action: close,
          })
        else toast.success('Carnet Jupyter ouvert sans exécuter son code.')
        return
      }
      if (file.name.toLowerCase().endsWith('.json') && !target.replace) {
        if (file.size > 8 * 1024 * 1024) throw new Error('Ce carnet dépasse 8 Mio.')
        const { notebook, application } = openNotebook(await file.text())
        const opened = addNotebook(notebook, true)
        if (application) {
          applicationFiles.current.add(opened)
          setMode('app')
          toggleSide(false)
          toast.success('Application ouverte. Aucun calcul lancé.')
        } else toast.success('Carnet ouvert sans exécuter son code.')
        return
      }
      const skipped: string[] = []
      const tables = await readTables(file, (message) => skipped.push(message))
      if (tables.length === 1 && !skipped.length) loadRows(tables[0], target)
      else setOverlay({ tables, target, skipped })
    } catch (e) {
      failed(e)
    } finally {
      setBusy(false)
    }
  }
  function add(type: InsertType, index: number, from?: Cell) {
    if (type === 'upload') {
      askImport({ index })
      return
    }
    const sourceDoc =
      from ??
      doc.cells
        .slice(0, index)
        .reverse()
        .find(
          (c) =>
            (type !== 'chart' || !c.parquet) &&
            (c.type === 'data' || asTable(state.results[c.id]?.value)),
        )
    const key = sourceDoc?.name
    const output = sourceDoc && state.results[sourceDoc.id]
    const rows = output && !output.stale ? asTable(output.value) : null
    const graph = suggestChart(type === 'chart' && rows && rows.length <= 1000 ? rows : null)
    const sources = {
      markdown: '',
      parameter: JSON.stringify(defaultParameter()),
      data: JSON.stringify(
        [
          { produit: 'A', ventes: 10 },
          { produit: 'B', ventes: 15 },
        ],
        null,
        2,
      ),
      sql: key ? 'SELECT * FROM "' + key + '" LIMIT 10;' : 'SELECT 1 AS resultat;',
      python: 'sum([1, 2, 3])',
      javascript: '[1, 2, 3].map(n => n * 2)',
      typescript: 'const total: number = 1 + 2 + 3\ntotal',
      chart: JSON.stringify(graph),
    }
    const name = freshName(doc, outputName(type))
    const cell = makeCell(
      type,
      name,
      sources[type],
      sourceDoc && ['chart', 'sql'].includes(type) ? [sourceDoc.id] : [],
    )
    if (type === 'sql' && (sourceDoc?.parquet || sourceDoc?.engine === 'duckdb')) cell.engine = 'duckdb'
    safe(() => {
      const start = doc.cells[0]
      if (
        type !== 'markdown' &&
        doc.cells.length === 1 &&
        isNewNote(start) &&
        !start.source &&
        start.id === focus
      ) {
        convert(start, type, sources[type])
        return
      }
      insert(cell, index)
      if (type === 'data' || type === 'parameter') void session.run(cell.id).catch(failed)
      if (type === 'chart' && graph.x && graph.y) void session.previewChart(cell.id).catch(failed)
    })
  }
  function convert(cell: Cell, to: CellType, text: string) {
    const { id } = cell
    const apply = () => {
      const current = session.snapshot()
      const excluded = new Set(affectedCells(current.doc, id))
      const table = current.doc.cells
        .slice(
          0,
          current.doc.cells.findIndex((c) => c.id === id),
        )
        .reverse()
        .find(
          (c) =>
            !excluded.has(c.id) &&
            (to === 'sql' || !c.parquet) &&
            (c.type === 'data' || asTable(current.results[c.id]?.value)),
        )
      let dependsOn = cell.dependsOn.filter(
        (dep) => to === 'sql' || !current.doc.cells.find((c) => c.id === dep)?.parquet,
      )
      let source = text
      let preview = false
      if (to === 'chart') {
        const candidate = dependsOn.find((dep) => asTable(current.results[dep]?.value)) ?? table?.id
        dependsOn = candidate ? [candidate] : []
        const output = candidate ? current.results[candidate] : undefined
        const rows = output && !output.stale ? asTable(output.value) : null
        const config = suggestChart(rows && rows.length <= 1000 ? rows : null)
        preview = !!config.x && !!config.y
        source = JSON.stringify(config)
      } else if (to === 'data' || to === 'parameter' || to === 'markdown') {
        dependsOn = []
        if (to === 'parameter') source = JSON.stringify(defaultParameter())
        if (to === 'data' && !isJsonTable(text)) source = ''
      } else if (to === 'sql' && !text.trim() && table && !dependsOn.length) {
        dependsOn = [table.id]
      }
      const name = isNewNote(cell) && focus === id ? freshName(current.doc, outputName(to)) : undefined
      const engine =
        to === 'sql' &&
        current.doc.cells.some((c) => dependsOn.includes(c.id) && (c.parquet || c.engine === 'duckdb'))
          ? 'duckdb'
          : undefined
      session.dispatch({ type: 'convert', id, to, source, dependsOn, name, engine })
      setFocus(id)
      if (to === 'parameter' || (to === 'data' && source)) void session.run(id).catch(failed)
      if (preview) void session.previewChart(id).catch(failed)
    }
    if (
      cell.source.trim() &&
      text.trim() &&
      (to === 'chart' || to === 'parameter' || (to === 'data' && !isJsonTable(text)))
    ) {
      setOverlay({
        title: 'Convertir en « ' + types[to] + ' » ?',
        description:
          'Cette conversion remplace le contenu par une nouvelle configuration. Vous pourrez l’annuler depuis la barre d’outils.',
        confirm: 'Convertir',
        action: apply,
      })
    } else safe(apply)
  }
  useEffect(() => {
    // Avoid copying private notebook titles into browser history.
    document.title = state.example ? doc.title + ' · Trame' : 'Carnet privé · Trame'
    const warn = (e: BeforeUnloadEvent) => {
      if (
        books.some(
          (b) => b.snapshot().dirty && !b.snapshot().localVersion && !drafts.isSaved(b.snapshot().doc),
        )
      ) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [state.example, doc.title, books, drafts])
  useEffect(() => {
    const narrow = window.matchMedia('(max-width: 860px)')
    const resize = () => toggleSide(!narrow.matches)
    narrow.addEventListener('change', resize)
    return () => narrow.removeEventListener('change', resize)
  }, [])
  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (overlay === 'report') {
      if (e.key === 'Escape') close()
      return
    }
    if (e.defaultPrevented || document.querySelector('[role="dialog"],[role="menu"]')) return
    if (e.key === 'Escape' && !overlay) {
      setPanel(undefined)
      if (mobile()) toggleSide(false)
    }
    if (overlay || !(e.ctrlKey || e.metaKey)) return
    if (e.key.toLowerCase() === 'f') {
      e.preventDefault()
      e.stopPropagation()
      setPanel({ type: 'find' })
      if (mobile()) toggleSide(false)
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLInputElement>('aside[aria-label="Détails du carnet"] input')
          ?.select(),
      )
    }
    if (e.key.toLowerCase() === 's') {
      e.preventDefault()
      setOverlay('export')
    }
    if (e.key === 'Enter' && !(e.target as HTMLElement)?.closest('aside,input,select,textarea')) {
      e.preventDefault()
      e.stopPropagation()
      if (!running) run(undefined, e.shiftKey || appMode)
    }
  })
  useEffect(() => {
    const key = (e: KeyboardEvent) => handleKey(e)
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])
  const togglePanel = (type: Drawer['type']) => {
    setPanel(panel?.type === type ? undefined : { type })
    if (mobile()) toggleSide(false)
  }
  return (
    <>
      {overlay === 'report' && <Report doc={doc} results={state.results} close={close} />}
      <div className={overlay === 'report' ? 'hidden' : 'flex h-dvh overflow-hidden'}>
        <a className="absolute -top-20 left-2 z-60 bg-background p-2 focus:top-2" href="#document">
          Aller au carnet
        </a>
        <input
          ref={input}
          type="file"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importFile(f)
          }}
        />
        {side && (
          <>
            <button
              className="hidden max-[861px]:fixed max-[861px]:inset-0 max-[861px]:z-35 max-[861px]:block max-[861px]:bg-heading/25"
              aria-label="Masquer la navigation"
              onClick={() => toggleSide(false)}
            />
            <aside
              className="flex w-61 shrink-0 flex-col border-r bg-sage px-3.5 text-ui text-subtle max-[1181px]:w-56 max-[1181px]:px-2.5 max-[861px]:fixed max-[861px]:inset-y-0 max-[861px]:left-0 max-[861px]:z-40 max-[861px]:w-[min(17rem,85vw)] max-[861px]:px-3 [&_h2]:mx-2.5 [&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:flex [&_h2]:items-center [&_h2]:gap-2 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-muted-foreground [&_h2_span]:ml-auto [&_h2_span]:font-mono [&_h2_span]:font-normal [&_footer]:border-t [&_footer]:pt-2 [&_footer]:pb-[max(0.75rem,env(safe-area-inset-bottom))]"
              aria-label="Espace de travail"
            >
              <div className="flex h-16 shrink-0 items-center gap-2.5 pr-1 pl-2 text-[1.4375rem] font-semibold tracking-tighter text-heading">
                <img src="/trame.svg" width="31" height="31" alt="" />
                Trame
                <IconButton
                  className="ml-auto"
                  label="Réduire la navigation"
                  onClick={() => toggleSide(false)}
                >
                  <PanelLeft />
                </IconButton>
              </div>
              <div className="pt-3">
                <Button
                  variant="outline"
                  className="mb-1 w-full justify-start gap-2.5 bg-background/80 text-heading [&_svg]:text-primary"
                  onClick={() => setOverlay('new')}
                >
                  <Plus size={18} />
                  Nouveau carnet
                </Button>
                <button className={ui.navAction} onClick={() => askImport()} disabled={busy}>
                  {busy ? <LoaderCircle className="animate-spin" /> : <FileUp />}Importer un fichier
                </button>
              </div>
              <div className="my-2 -mx-1 flex-1 overflow-auto overscroll-contain px-1 [scrollbar-width:thin]">
                <nav aria-label="Carnets">
                  <h2>Mes carnets</h2>
                  {books.map((s) => {
                    const d = s.snapshot().doc
                    return (
                      <div
                        className={
                          'group/book my-0.5 flex min-h-9 min-w-0 items-center rounded-md pr-1 transition-colors hover:bg-accent [&>button:first-child]:flex [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1 [&>button:first-child]:items-center [&>button:first-child]:gap-2.5 [&>button:first-child]:py-2 [&>button:first-child]:pl-2.5 [&>button:first-child>svg]:size-4 ' +
                          (s === session ? 'bg-mint font-semibold text-primary' : '')
                        }
                        key={d.id}
                      >
                        <button
                          aria-current={s === session ? 'page' : undefined}
                          onClick={() => change(s)}
                          title={d.title.length > 22 ? d.title : undefined}
                        >
                          <NotebookText />
                          <span className="truncate">{d.title || 'Sans titre'}</span>
                        </button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              size="icon-xs"
                              variant="ghost"
                              className="opacity-0 transition-opacity group-hover/book:opacity-100 group-focus-within/book:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
                              aria-label={'Options du carnet ' + d.title}
                            >
                              <Ellipsis />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem
                              onSelect={() => {
                                change(s)
                                setOverlay('rename')
                              }}
                            >
                              <Pencil />
                              Renommer
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onSelect={() =>
                                addNotebook(
                                  { ...d, title: (d.title + ' (copie)').slice(0, 256) },
                                  untrusted.current.has(s),
                                  true,
                                )
                              }
                            >
                              <Copy />
                              Dupliquer
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem className="text-destructive" onSelect={() => askDelete(s)}>
                              <Trash2 />
                              Supprimer
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    )
                  })}
                </nav>
                <nav
                  className="mt-5 border-t [&_button]:min-h-8 [&_button]:py-1.5 [&_button]:font-mono [&_button]:text-xs [&_button]:font-normal"
                  aria-label="Cellules du carnet"
                >
                  <h2>
                    Sommaire <span>{doc.cells.length}</span>
                  </h2>
                  {doc.cells.map((c) => (
                    <button
                      key={c.id}
                      className={ui.navAction}
                      aria-current={active === c.id ? 'location' : undefined}
                      onClick={() => jump(c.id)}
                    >
                      <Glyph type={c.type} />
                      <span className="truncate">{c.name}</span>
                      {state.results[c.id]?.stale ? (
                        <span
                          className="ml-auto size-2 shrink-0 rounded-full bg-warning"
                          title="À relancer"
                        />
                      ) : state.running === c.id ? (
                        <LoaderCircle className="animate-spin ml-auto" />
                      ) : null}
                    </button>
                  ))}
                  {!doc.cells.length && <p className={ui.muted + ' ' + 'pl-2'}>Aucune cellule</p>}
                </nav>
              </div>
              <footer>
                <button
                  onClick={() => togglePanel('explore')}
                  className={ui.navAction}
                  aria-pressed={panel?.type === 'explore'}
                >
                  <Database /> Variables et fonctions
                </button>
                <button
                  onClick={() => togglePanel('journal')}
                  className={ui.navAction}
                  aria-pressed={panel?.type === 'journal'}
                >
                  <Clock3 />
                  Journal d’activité
                </button>
                <button onClick={() => setOverlay('help')} className={ui.navAction}>
                  <CircleHelp />
                  Guide rapide
                </button>
                <button
                  onClick={() => setOverlay('privacy')}
                  className="mt-1.5 flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs hover:bg-accent [&_svg]:size-5 [&_svg]:text-primary [&_svg:last-child]:ml-auto [&_svg:last-child]:size-3.5 [&_svg:last-child]:text-muted-foreground [&_b]:font-semibold [&_b]:text-heading [&_small]:block [&_small]:text-caption [&_small]:text-muted-foreground"
                >
                  <ShieldCheck />
                  <span>
                    <b>Session locale</b>
                    <small>Confidentialité et stockage</small>
                  </span>
                  <ChevronRight />
                </button>
              </footer>
            </aside>
          </>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-16 shrink-0 items-center gap-3 border-b px-6 max-[1181px]:px-4 max-[861px]:h-14 max-[861px]:gap-2 max-[861px]:px-3 max-[690px]:gap-1 max-[690px]:px-1.5">
            {!side && (
              <IconButton label="Afficher la navigation" onClick={() => toggleSide(true)}>
                <PanelLeft />
              </IconButton>
            )}
            <div className="flex min-w-0 items-center gap-2.5 text-ui text-muted-foreground [&>svg]:size-4 [&>b]:truncate [&>b]:font-medium [&>b]:text-subtle max-[1100px]:[&>b]:hidden max-[1100px]:[&>svg]:hidden max-[580px]:hidden">
              <NotebookText />
              <b>{doc.title || 'Sans titre'}</b>
              <DraftStatus
                drafts={drafts}
                doc={doc}
                fallback={documentStatus}
                onClick={() => togglePanel('versions')}
              />
            </div>
            <div className="ml-auto flex items-center gap-1 max-[861px]:gap-0">
              {!appMode && (
                <div className="mr-1 flex items-center max-[900px]:hidden">
                  <IconButton
                    label="Annuler la dernière modification"
                    disabled={!session.canUndo}
                    onClick={() => session.undo()}
                  >
                    <Undo2 />
                  </IconButton>
                  <IconButton
                    label="Rétablir"
                    disabled={!session.canRedo}
                    onClick={() => session.undo(true)}
                  >
                    <Redo2 />
                  </IconButton>
                </div>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    title="Changer de vue"
                    aria-label={'Vue · ' + views[mode].title}
                    className={reading ? 'bg-mint text-primary' : ''}
                  >
                    {reading ? <ViewIcon /> : <Eye />}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  {(Object.keys(views) as (keyof typeof views)[]).map((k) => {
                    const { icon: Icon, title } = views[k]
                    return (
                      <DropdownMenuItem
                        key={k}
                        onSelect={() => {
                          setFocus(undefined)
                          setMode(k)
                          if (k === 'app') {
                            if (notebook.current) notebook.current.scrollTop = 0
                            toggleSide(false)
                          }
                          setPanel(undefined)
                        }}
                      >
                        <Icon />
                        {title}
                        {mode === k && <Check className="ml-auto" />}
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
              {!appMode && (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Explorer les variables et fonctions"
                  aria-pressed={panel?.type === 'explore'}
                  title="Variables, tableaux et fonctions"
                  className="text-subtle aria-pressed:bg-mint aria-pressed:text-primary max-[1220px]:w-8 max-[1220px]:px-0!"
                  onClick={() => togglePanel('explore')}
                >
                  <Database />
                  <span className="max-[1220px]:hidden">Variables</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                aria-label="Partager et exporter le carnet"
                title="Partager et exporter le carnet"
                className="text-subtle max-[760px]:w-8 max-[760px]:px-0!"
                onClick={() => setOverlay('export')}
              >
                <Share2 />
                <span className="max-[760px]:hidden">Partager</span>
              </Button>
              {appMode ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!!running}
                  aria-label="Rapport PDF"
                  title="Rapport PDF"
                  className="max-[560px]:w-8 max-[560px]:px-0!"
                  onClick={() => setOverlay('report')}
                >
                  <Printer />
                  <span className="max-[560px]:hidden">PDF</span>
                </Button>
              ) : (
                <>
                  {' '}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Outils du carnet"
                        title="Outils du carnet"
                      >
                        <Ellipsis />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-60">
                      <DropdownMenuItem onSelect={() => togglePanel('find')}>
                        <Search />
                        Rechercher et remplacer
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => togglePanel('versions')}>
                        <History />
                        Versions locales
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => togglePanel('explore')}>
                        <Database /> Variables et fonctions
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => togglePanel('compare')}>
                        <Columns2 />
                        Comparer les résultats
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => togglePanel('graph')}>
                        <Network />
                        Dépendances
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => togglePanel('engine')}>
                        <SlidersHorizontal />
                        Mode de calcul
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={!!running || !doc.cells.some((c) => c.type !== 'markdown')}
                        onSelect={() => run(undefined, true)}
                      >
                        <RefreshCw />
                        {state.interactive ? 'Relancer tous les calculs' : 'Actualiser les résultats'}
                      </DropdownMenuItem>
                      <div className="hidden max-[900px]:block">
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={!session.canUndo} onSelect={() => session.undo()}>
                          <Undo2 />
                          Annuler
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={!session.canRedo}
                          onSelect={() => session.undo(true)}
                        >
                          <Redo2 />
                          Rétablir
                        </DropdownMenuItem>
                      </div>
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div className="mx-2 h-5 w-px bg-border max-[690px]:hidden" />
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-pressed={panel?.type === 'ai'}
                    className="h-8.5 text-subtle aria-pressed:bg-mint aria-pressed:text-primary max-[1100px]:w-8 max-[1100px]:px-0! max-[1100px]:[&_span]:hidden"
                    onClick={() => togglePanel('ai')}
                    aria-label="Assistant"
                  >
                    <MessageSquareText />
                    <span>Assistant</span>
                  </Button>
                </>
              )}
              <Button
                size="sm"
                className="ml-1 h-8.5 gap-2 max-[690px]:gap-1 max-[690px]:text-xs [&_svg]:size-3.5!"
                disabled={!running && !doc.cells.some((c) => c.type !== 'markdown')}
                onClick={() => (running ? session.stop() : run(undefined, appMode))}
              >
                {running ? (
                  <>
                    <Square fill="currentColor" />
                    Arrêter
                  </>
                ) : appMode && !state.interactive ? (
                  <>
                    <RefreshCw />
                    Actualiser
                  </>
                ) : (
                  <>
                    <Play fill="currentColor" />
                    Tout exécuter
                  </>
                )}
              </Button>
            </div>
          </header>
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <div
              className="@container min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain scroll-pt-4"
              ref={notebook}
              onDragOverCapture={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return
                e.preventDefault()
                e.stopPropagation()
                e.dataTransfer.dropEffect = reading || busy ? 'none' : 'copy'
                if (!reading && !busy) showDrop(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) showDrop(false)
              }}
              onDropCapture={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return
                e.preventDefault()
                e.stopPropagation()
                showDrop(false)
                if (reading || busy) return
                if (e.dataTransfer.files.length !== 1) {
                  toast.error('Déposez un seul fichier à la fois.')
                  return
                }
                importTo.current = { index: doc.cells.length }
                void importFile(e.dataTransfer.files[0])
              }}
            >
              {dropping && (
                <div className="pointer-events-none sticky top-4 z-10 mx-auto -mb-13 flex h-13 w-9/10 items-center justify-center gap-2 rounded-lg border border-dashed border-primary bg-mint text-primary">
                  <FileUp />
                  Déposer le fichier pour l’importer
                </div>
              )}
              <main
                id="document"
                data-application={appMode ? '' : undefined}
                data-reading={reading ? '' : undefined}
                className="group/doc mx-auto w-[min(57.375rem,90%)] pt-[clamp(1.5rem,3.8vh,2.75rem)] pb-24 @max-[720px]:w-[calc(100%-2.375rem)] @max-[720px]:pt-6 @max-[545px]:w-[calc(100%-1.625rem)] data-reading:[&>section]:mb-6"
              >
                <div className="mb-3 flex items-center justify-between gap-4 @max-[545px]:items-start @max-[545px]:gap-2 [&_h1]:min-w-0 [&_h1]:font-serif [&_h1]:text-[clamp(2rem,5cqi,2.6875rem)] [&_h1]:leading-tight [&_h1]:font-medium [&_h1]:tracking-[-0.043em] [&_h1]:wrap-anywhere [&_h1]:text-heading @max-[545px]:[&_h1]:text-[clamp(1.625rem,8cqi,2rem)] [&_h1_button]:max-w-full [&_h1_button]:text-left [&_h1_svg]:ml-3 [&_h1_svg]:inline-block [&_h1_svg]:size-4 [&_h1_svg]:align-middle [&_h1_svg]:text-muted-foreground [&_h1_svg]:opacity-0 [&_h1_button:is(:hover,:focus-visible)_svg]:opacity-100 @max-[545px]:[&_h1_svg]:hidden">
                  <h1>
                    {reading ? (
                      doc.title
                    ) : (
                      <button onClick={() => setOverlay('rename')} aria-label={'Renommer ' + doc.title}>
                        {doc.title || 'Sans titre'}
                        <Pencil />
                      </button>
                    )}
                  </h1>
                  {reading ? (
                    <Button variant="outline" size="sm" onClick={() => setMode('edit')}>
                      <Pencil />
                      Modifier
                    </Button>
                  ) : (
                    <AddBlock onPick={(t) => add(t, doc.cells.length)} />
                  )}
                </div>
                {state.interactive && (
                  <button
                    className="mb-3 -ml-2 flex items-center gap-2 rounded-md px-2 py-1 text-xs text-primary hover:bg-sage"
                    onClick={() => togglePanel('engine')}
                  >
                    <SlidersHorizontal size={14} />
                    Mode interactif · variables partagées
                  </button>
                )}
                {appMode && (
                  <ApplicationForm
                    session={session}
                    state={state}
                    untrusted={untrusted.current.has(session)}
                    upload={(c) => askImport({ index: doc.cells.indexOf(c), replace: c.id })}
                  />
                )}
                {!!missing.length && !reading && (
                  <div className="my-4 rounded-lg bg-sage p-4 text-ui [&_button]:h-auto [&_button]:max-w-full [&_button]:py-1.5 [&_button]:wrap-anywhere [&_button]:whitespace-normal">
                    <p>
                      Pour utiliser ce carnet, chargez les fichiers attendus dans les cellules de
                      données.
                    </p>
                    <div className="flex flex-wrap gap-2 mt-3">
                      {missing.map((c) => (
                        <Button
                          variant="outline"
                          key={c.id}
                          size="sm"
                          onClick={() => askImport({ index: doc.cells.indexOf(c), replace: c.id })}
                        >
                          <Upload />
                          {c.name}
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
                {!doc.cells.length && !reading && (
                  <div className="mt-8 rounded-xl border border-dashed border-input px-5 py-14 text-center [&>svg]:mx-auto [&>svg]:mb-4 [&>svg]:size-8 [&>svg]:text-primary [&_h2]:font-serif [&_h2]:text-2xl [&_h2]:font-medium [&_h2]:tracking-tight [&_p]:mt-2 [&_p]:mb-5 [&_p]:text-muted-foreground">
                    <Layers3 />
                    <h2>Un carnet à composer</h2>
                    <p>Ajoutez une note, un calcul ou vos propres données.</p>
                    <div className="flex flex-wrap gap-2 justify-center">
                      <Button onClick={() => add('markdown', 0)}>
                        <FileText />
                        Texte
                      </Button>
                      <Button variant="outline" onClick={() => add('python', 0)}>
                        Python
                      </Button>
                      <Button variant="outline" onClick={() => askImport()}>
                        <Upload />
                        Importer
                      </Button>
                    </div>
                  </div>
                )}
                {doc.cells.map((c, i) =>
                  appMode && (c.type === 'parameter' || c.type === 'data') ? null : (
                    <Fragment key={doc.id + '/' + c.id}>
                      <section
                        className="group/cell relative min-w-0 scroll-my-5 data-[drop=top]:before:-top-4 data-[drop=bottom]:before:-bottom-4 data-drop:before:pointer-events-none data-drop:before:absolute data-drop:before:inset-x-0 data-drop:before:h-0.5 data-drop:before:bg-primary"
                        id={'cell-' + c.id}
                        onFocus={() => setActive(c.id)}
                        data-drop={
                          position === i
                            ? 'top'
                            : position === doc.cells.length && i === position - 1
                              ? 'bottom'
                              : undefined
                        }
                        onDragOverCapture={(e) => {
                          if (!drag.current) return
                          e.preventDefault()
                          e.stopPropagation()
                          const box = e.currentTarget.getBoundingClientRect()
                          setPosition(i + Number(e.clientY > box.top + box.height / 2))
                        }}
                        onDropCapture={(e) => {
                          const id = drag.current
                          if (!id) return
                          e.preventDefault()
                          e.stopPropagation()
                          const from = doc.cells.findIndex((x) => x.id === id)
                          const box = e.currentTarget.getBoundingClientRect()
                          const target = i + Number(e.clientY > box.top + box.height / 2)
                          const index = target - Number(from < target)
                          drag.current = undefined
                          setPosition(undefined)
                          if (index !== from) safe(() => session.dispatch({ type: 'move', id, index }))
                        }}
                      >
                        {!reading && (
                          <span
                            className="absolute top-2 right-full flex h-8 w-6 cursor-grab items-center justify-center text-muted-foreground opacity-0 transition-opacity select-none group-hover/cell:opacity-100 active:cursor-grabbing @max-[720px]:w-4 @max-[545px]:hidden"
                            draggable
                            title="Glisser pour déplacer"
                            aria-hidden="true"
                            onDragStart={(e) => {
                              drag.current = c.id
                              e.dataTransfer.effectAllowed = 'move'
                              e.dataTransfer.setData('application/x-trame-cell', c.id)
                            }}
                            onDragEnd={() => {
                              drag.current = undefined
                              setPosition(undefined)
                            }}
                          >
                            <GripVertical size={17} />
                          </span>
                        )}
                        <CellView
                          key={c.type}
                          cell={c}
                          onNext={() => add('markdown', i + 1)}
                          convert={(type, text) => convert(c, type, text)}
                          upload={(csv) => {
                            if (csv !== undefined) {
                              importTo.current = { index: i, replace: c.id }
                              void importFile(new File([csv], 'tableau.csv', { type: 'text/csv' }))
                            } else {
                              const current = session.snapshot().doc.cells.find((x) => x.id === c.id)
                              askImport(
                                current?.source.trim() ? { index: i + 1 } : { index: i, replace: c.id },
                              )
                            }
                          }}
                          state={state}
                          session={session}
                          index={i}
                          reading={reading}
                          autoFocus={focus === c.id}
                          run={() => run(c.id)}
                          trace={() => setPanel({ type: 'trace', id: c.id })}
                          assist={() => setPanel({ type: 'ai', id: c.id })}
                          onChart={() => add('chart', i + 1, c)}
                          onSql={() => queryTable(c)}
                          explore={(id) => setPanel({ type: 'explore', id })}
                          useFunction={(name) => useCallable(c, name)}
                          replace={() => askImport({ index: i, replace: c.id })}
                          duplicate={() =>
                            safe(() =>
                              insert(
                                { ...c, id: crypto.randomUUID(), name: freshName(doc, c.name) },
                                i + 1,
                              ),
                            )
                          }
                          remove={() =>
                            setOverlay({
                              title: 'Supprimer « ' + c.name + ' » ?',
                              description:
                                'Les résultats des cellules qui en dépendent devront être recalculés.',
                              confirm: 'Supprimer',
                              danger: true,
                              action: () => session.dispatch({ type: 'remove', id: c.id }),
                            })
                          }
                        />
                      </section>
                      {!reading && i < doc.cells.length - 1 && (
                        <div className="group/insert relative flex h-9 items-center justify-center gap-2 before:h-px before:flex-1 before:bg-border before:opacity-0 after:h-px after:flex-1 after:bg-border after:opacity-0 hover:before:opacity-100 hover:after:opacity-100 focus-within:before:opacity-100 focus-within:after:opacity-100">
                          <AddBlock small onPick={(t) => add(t, i + 1)} />
                        </div>
                      )}
                    </Fragment>
                  ),
                )}
                {!reading && !!doc.cells.length && (
                  <div className="my-2 flex items-center gap-4 text-xs text-muted-foreground @max-[720px]:[&>span]:hidden">
                    <AddBlock onPick={(t) => add(t, doc.cells.length)} />
                    <span>Alt + Entrée pour continuer · / pour les commandes</span>
                  </div>
                )}
              </main>
            </div>
            {panel && (
              <aside
                className="w-[min(22rem,100%)] shrink-0 overflow-auto overscroll-contain border-l bg-background max-[1181px]:absolute max-[1181px]:inset-y-0 max-[1181px]:right-0 max-[1181px]:z-25 max-[1181px]:shadow-flyout"
                aria-label="Détails du carnet"
              >
                {panel.type === 'ai' ? (
                  <Assistant
                    onCreate={(d) => addNotebook(d, true, true)}
                    key={doc.id + panel.id}
                    session={session}
                    initialId={panel.id}
                    onClose={() => setPanel(undefined)}
                  />
                ) : panel.type === 'explore' ? (
                  <Explorer
                    key={doc.id + ':' + panel.id}
                    session={session}
                    initialId={panel.id}
                    close={() => setPanel(undefined)}
                    jump={jump}
                    query={queryTable}
                    useFunction={useCallable}
                    copy={(name, rows) =>
                      safe(() => {
                        const copy = makeCell('data', freshName(doc, name), JSON.stringify(rows))
                        insert(copy, doc.cells.length)
                        void session.run(copy.id).catch(failed)
                      })
                    }
                  />
                ) : panel.type === 'versions' ? (
                  <Versions
                    key={doc.id}
                    drafts={drafts}
                    onRecover={(d) => addNotebook(d, true, true)}
                    doc={doc}
                    onSaved={(d, id) => session.markSaved(d, id)}
                    onDelete={(id) => books.forEach((b) => b.versionDeleted(id))}
                    onRestore={(d, id) => {
                      const copy = addNotebook(d, true, true)
                      copy.markSaved(copy.snapshot().doc, id)
                    }}
                    onClose={() => setPanel(undefined)}
                  />
                ) : panel.type === 'journal' || panel.type === 'trace' ? (
                  <Inspector
                    state={state}
                    id={panel.id}
                    close={() => setPanel(undefined)}
                    jump={jump}
                    clear={askClear}
                    explore={(id) => setPanel({ type: 'explore', id })}
                    registry={session.registry}
                  />
                ) : (
                  <ToolsPanel
                    key={doc.id + panel.type}
                    type={panel.type}
                    session={session}
                    jump={jump}
                    close={() => setPanel(undefined)}
                  />
                )}
              </aside>
            )}
          </div>
        </div>
        {overlay === 'import' && (
          <ImportDialog
            close={close}
            busy={busy}
            parquet={doc.cells.find((c) => c.id === importTo.current.replace)?.parquet}
            replace={doc.cells.find((c) => c.id === importTo.current.replace)?.name}
            choose={chooseFile}
            paste={(csv) => void importFile(new File([csv], 'tableau.csv', { type: 'text/csv' }))}
          />
        )}
        {overlay === 'export' && (
          <Sharing
            doc={doc}
            close={close}
            running={!!running}
            markExported={() => session.markExported()}
            preview={() => {
              close()
              setFocus(undefined)
              setPanel(undefined)
              setMode('app')
              toggleSide(false)
              if (notebook.current) notebook.current.scrollTop = 0
            }}
            report={() => setOverlay('report')}
          />
        )}
        {(overlay === 'new' || overlay === 'rename') && (
          <NameDialog
            close={close}
            initial={overlay === 'rename' ? doc.title : undefined}
            confirm={(title) => {
              if (overlay === 'new') {
                const start = makeCell('markdown', 'note', '')
                addNotebook(blank(title, [start]))
                setFocus(start.id)
              } else safe(() => session.dispatch({ type: 'rename', title }))
              close()
            }}
          />
        )}
        {(overlay === 'help' || overlay === 'privacy') && (
          <Help privacy={overlay === 'privacy'} close={close} />
        )}
        {typeof overlay === 'object' &&
          ('query' in overlay ? (
            <QueryDialog
              name={overlay.query.name}
              rows={overlay.rows}
              initialEngine={overlay.query.engine}
              requireDuckDB={overlay.query.parquet}
              close={close}
              create={(sql, execute, engine) =>
                safe(() => createQuery(overlay.query, sql, execute, engine))
              }
            />
          ) : 'tables' in overlay ? (
            <Modal
              title="Sélectionner une feuille"
              body="Seule la feuille choisie entrera dans le carnet. Pour croiser deux feuilles, importez le classeur une seconde fois."
              close={close}
            >
              {overlay.tables.map((t) => (
                <button
                  className={ui.fileFormat + ' ' + 'min-w-0'}
                  key={t.name}
                  onClick={() => safe(() => loadRows(t, overlay.target))}
                >
                  <Glyph type="data" />
                  <span className="min-w-0">
                    <b>
                      {t.name} · {t.rows.length} ligne{t.rows.length > 1 ? 's' : ''}
                    </b>
                    <small className="truncate">{Object.keys(t.rows[0]).join(' · ')}</small>
                  </span>
                  <ChevronRight />
                </button>
              ))}
              {!!overlay.skipped.length && (
                <details className={ui.queryFields}>
                  <summary>Feuilles ignorées ({overlay.skipped.length})</summary>
                  {overlay.skipped.map((message, i) => (
                    <p key={i} className={ui.muted + ' ' + 'mt-2 wrap-anywhere'}>
                      {message}
                    </p>
                  ))}
                </details>
              )}
            </Modal>
          ) : (
            <Modal title={overlay.title} body={overlay.description} close={close}>
              <DialogFooter>
                <Button variant="outline" onClick={close}>
                  Annuler
                </Button>
                <Button
                  variant={overlay.danger ? 'destructive' : 'default'}
                  onClick={() => {
                    close()
                    safe(overlay.action)
                  }}
                >
                  {overlay.confirm}
                </Button>
              </DialogFooter>
            </Modal>
          ))}
      </div>
    </>
  )
}
export default App
