import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  LoaderCircle,
  LockKeyhole,
  MessageSquareText,
  PencilLine,
  RefreshCw,
  SendHorizontal,
  TextQuote,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import type { Cell, Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import type { Session } from '@/lib/session'
import { freshName, makeCell, types } from '@/lib/templates'
import { notebookPrompt } from './notebookProposal'
import { NotebookReview } from './NotebookReview'

type Provider = 'ollama' | 'openrouter'
type Capabilities = { providers: Provider[]; models: Partial<Record<Provider, string>> }
type Editable = Cell & { type: Exclude<Cell['type'], 'data' | 'chart' | 'parameter'> }
type CellLanguage = Editable['type'] | 'duckdb'
type RequestBody =
  | { language: CellLanguage; instruction: string; source?: string }
  | { kind: 'notebook'; instruction: string }
type Preview = { content: RequestBody; provider?: Provider; model?: string; original?: string }
type Props = {
  session: Session
  initialId?: string
  onClose: () => void
  onCreate: (doc: Notebook) => void
}
const destinations = { ollama: 'Ollama en local', openrouter: 'OpenRouter à distance' }
const field =
  'mt-1.5 block w-full min-w-0 rounded-md border bg-background px-2.5 py-2 text-[13px] leading-5 font-normal outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30'
const disclosure =
  'flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 rounded-md border px-2.5 font-medium transition-colors hover:bg-accent hover:text-accent-foreground [&::-webkit-details-marker]:hidden'

async function capabilities(signal: AbortSignal): Promise<Capabilities> {
  const res = await fetch('/api/capabilities', {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]),
  })
  if (!res.ok) throw new Error()
  return res.json()
}

async function generate(
  body: RequestBody & { provider: Provider },
  signal: AbortSignal,
): Promise<string> {
  const res = await fetch('/api/assist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'same-origin',
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || typeof data?.source !== 'string' || !data.source.trim()) {
    throw new Error(typeof data?.message === 'string' ? data.message : 'La génération a échoué.')
  }
  return data.source
}

const languages = { ...types, sql: 'SQLite', duckdb: 'DuckDB' }

function languageOf(cell: Editable): CellLanguage {
  return cell.type === 'sql' && cell.engine === 'duckdb' ? 'duckdb' : cell.type
}

function prompt(request: RequestBody) {
  if ('kind' in request) return notebookPrompt(request.instruction)
  const { language, instruction, source } = request
  const format =
    language === 'markdown'
      ? 'Renvoie uniquement le texte en Markdown.'
      : 'Renvoie uniquement le code ' +
        languages[language] +
        ', sans balises Markdown, accès réseau ou installation.' +
        (language === 'duckdb'
          ? ' Utilise les tables liées en mémoire, sans accès aux fichiers ni extension externe.'
          : language === 'sql'
            ? ''
            : ' Termine par une expression compatible JSON, sans return global.')
  return [format, instruction, source && 'Contenu actuel de la cellule\n' + source]
    .filter(Boolean)
    .join('\n\n')
}

export function Assistant({ session, initialId, onClose, onCreate }: Props) {
  const { doc } = useSyncExternalStore(session.subscribe, session.snapshot)
  const cells = doc.cells.filter(
    (cell): cell is Editable => !['chart', 'data', 'parameter'].includes(cell.type),
  )
  const [whole, setWhole] = useState(!initialId)
  const [id, setId] = useState(initialId)
  const cell = cells.find((c) => c.id === id) ?? cells.find((c) => c.type !== 'markdown') ?? cells[0]
  function addText() {
    try {
      const newCell = makeCell('markdown', freshName(doc, 'texte'), '')
      session.dispatch({ type: 'insert', cell: newCell, index: doc.cells.length })
      setId(newCell.id)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Ajout impossible.')
    }
  }
  return (
    <div className="min-w-0 px-4 pb-6 text-[13px] leading-5">
      <header className="mb-4 flex h-14 items-center justify-between border-b">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquareText className="size-4 text-primary" />
          Assistant
        </h2>
        <Button size="icon-sm" variant="ghost" aria-label="Fermer l’assistant" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div
        role="group"
        aria-label="Objet de la demande"
        className="mb-4 grid grid-cols-2 rounded-lg bg-muted p-1"
      >
        {([true, false] as const).map((mode) => (
          <Button
            key={String(mode)}
            variant="ghost"
            size="sm"
            aria-pressed={whole === mode}
            className="px-1 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs"
            onClick={() => setWhole(mode)}
          >
            {mode ? 'Nouveau carnet' : 'Cellule'}
          </Button>
        ))}
      </div>
      {whole || cell ? (
        <Draft
          key={doc.id + '/' + (whole ? 'notebook' : cell.id + '/' + languageOf(cell))}
          session={session}
          cell={whole ? undefined : cell}
          onCreate={onCreate}
          cells={cells}
          select={setId}
        />
      ) : (
        <div className="space-y-3">
          <p>Ajoutez une cellule de texte ou de code pour commencer.</p>
          <Button size="sm" onClick={addText}>
            Ajouter une cellule de texte
          </Button>
        </div>
      )}
    </div>
  )
}

function Draft({
  session,
  cell,
  cells,
  select,
  onCreate,
}: {
  session: Session
  cell?: Editable
  cells: Editable[]
  select: (id: string) => void
  onCreate: Props['onCreate']
}) {
  const providers = useQuery({
    queryKey: ['assistant', 'capabilities'],
    queryFn: ({ signal }) => capabilities(signal),
    retry: false,
    networkMode: 'always',
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })
  const [destination, setDestination] = useState<Provider | ''>('')
  const instructionId = useId()
  const [instruction, setInstruction] = useState('')
  const [include, setInclude] = useState(false)
  const [preview, setPreview] = useState<Preview>()
  const [proposal, setProposal] = useState<string>()
  const [consent, setConsent] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  const allowed = providers.data?.providers ?? []
  const provider = destination && allowed.includes(destination) ? destination : undefined
  const request = useMutation({
    retry: false,
    gcTime: 0,
    networkMode: 'always',
    mutationFn: (body: RequestBody & { provider: Provider }) => {
      abort.current = new AbortController()
      return generate(body, abort.current.signal)
    },
  })
  useEffect(() => () => abort.current?.abort(), [])
  const stale = preview && preview.original !== cell?.source
  const includeSource = cell && include && cell.source.length > 0 && cell.source.length <= 24_000
  const example = !cell
    ? 'Compare les ventes de trois magasins fictifs. Calcule le total par magasin en SQL et trace un graphique.'
    : cell.type === 'markdown'
      ? 'Propose un titre et trois points à vérifier.'
      : cell.type === 'sql'
        ? 'Limite le résultat de cette requête aux cinq premières lignes.'
        : 'Calcule la moyenne de 12, 16 et 20 et arrondis-la à une décimale.'

  function review() {
    const content: RequestBody = cell
      ? {
          instruction: instruction.trim(),
          language: languageOf(cell),
          source: includeSource ? cell.source : undefined,
        }
      : { kind: 'notebook', instruction: instruction.trim() }
    if (provider && new Blob([JSON.stringify({ ...content, provider })]).size > 65536) {
      toast.error(
        'La demande dépasse 64 Kio. Raccourcissez la consigne ou retirez le contenu de la cellule.',
      )
      return
    }
    setConsent(false)
    setPreview({
      content,
      original: cell?.source,
      provider,
      model: provider && providers.data?.models[provider],
    })
  }

  function send() {
    if (!consent || !preview?.provider || stale || request.isPending) return
    if (cell) session.logAction('Proposition demandée à ' + destinations[preview.provider], cell.id)
    request.mutate(
      { ...preview.content, provider: preview.provider },
      {
        onSuccess: setProposal,
        onError: (error) => {
          setConsent(false)
          toast.error(error instanceof TypeError ? 'API locale indisponible.' : error.message)
        },
      },
    )
  }

  async function copy() {
    if (!preview) return
    try {
      await navigator.clipboard.writeText(prompt(preview.content))
      toast.success('Consigne copiée.')
    } catch {
      text.current?.select()
      toast.error('Copiez le texte sélectionné avec le raccourci de votre clavier.')
    }
  }

  function back() {
    setPreview(undefined)
    setProposal(undefined)
    request.reset()
  }

  function apply() {
    if (!cell || !preview || !proposal?.trim() || stale || request.isPending) return
    try {
      session.dispatch({ type: 'update', id: cell.id, patch: { source: proposal } })
      setInclude(false)
      setInstruction('')
      back()
      toast.success('Cellule modifiée sans exécution.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Modification impossible.')
    }
  }

  if (preview)
    return (
      <div className="space-y-4">
        <Button size="sm" variant="ghost" className="-ml-2" onClick={back} disabled={request.isPending}>
          <ArrowLeft />
          Modifier la consigne
        </Button>
        <div>
          <p className="font-semibold">{proposal === undefined ? 'Aperçu' : 'Proposition à relire'}</p>
          <p className="break-all text-muted-foreground">
            {cell ? cell.name + ' (' + languages[languageOf(cell)] + ')' : 'Nouveau carnet'}
          </p>
        </div>
        {stale && (
          <p role="alert" className="text-destructive">
            La cellule a changé. Vérifiez à nouveau la consigne.
          </p>
        )}
        {proposal !== undefined && !cell ? (
          <NotebookReview
            source={proposal}
            onChange={setProposal}
            onCreate={onCreate}
            running={!!session.snapshot().running}
          />
        ) : proposal !== undefined && cell ? (
          <>
            <details className="group">
              <summary className={disclosure}>
                Contenu actuel
                <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" />
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
                {cell.source || 'Cellule vide'}
              </pre>
            </details>
            <label className="block font-medium">
              Nouveau contenu
              <textarea
                value={proposal}
                onChange={(event) => setProposal(event.target.value)}
                rows={10}
                spellCheck={false}
                className={field + ' font-mono'}
              />
            </label>
            <p className="text-muted-foreground">
              Relisez et ajustez la proposition avant de remplacer la cellule.
            </p>
            <Button
              className="w-full"
              disabled={
                !!stale || !proposal.trim() || proposal === cell.source || !!session.snapshot().running
              }
              onClick={apply}
            >
              <Check />
              Remplacer sans exécuter
            </Button>
          </>
        ) : preview.provider ? (
          <>
            <div className="rounded-md bg-muted p-3 break-words">
              <p className="font-medium">{destinations[preview.provider]}</p>
              <p className="text-xs text-muted-foreground">{preview.model}</p>
            </div>
            <p className="max-h-44 overflow-auto whitespace-pre-wrap break-words">
              {preview.content.instruction}
            </p>
            {'source' in preview.content && preview.content.source && (
              <pre className="max-h-52 overflow-auto rounded-md border p-2 text-xs whitespace-pre-wrap break-all">
                {preview.content.source}
              </pre>
            )}
            <p className="text-muted-foreground">
              {preview.provider === 'openrouter'
                ? 'OpenRouter et son fournisseur recevront ce texte. L’appel peut être facturé. Retirez les secrets et données sensibles.'
                : 'Ollama recevra ce texte uniquement si son cloud est désactivé.'}{' '}
              {cell ? 'Aucun résultat n’est joint.' : 'Aucune cellule du carnet actuel n’est jointe.'}
            </p>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 accent-primary"
                checked={consent}
                disabled={request.isPending}
                onChange={(event) => setConsent(event.target.checked)}
              />
              J’autorise l’envoi du contenu affiché.
            </label>
            <Button
              className="w-full"
              onClick={send}
              disabled={!consent || !!stale || request.isPending}
            >
              {request.isPending ? (
                <>
                  <LoaderCircle className="animate-spin" />
                  Génération en cours…
                </>
              ) : (
                <>
                  <SendHorizontal />
                  Envoyer la consigne
                </>
              )}
            </Button>
          </>
        ) : (
          <>
            <textarea
              ref={text}
              readOnly
              aria-label="Consigne préparée"
              className={field}
              rows={10}
              value={prompt(preview.content)}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button className="w-full" onClick={copy}>
              <Copy />
              Copier la consigne
            </Button>
            <p className="text-muted-foreground">
              Aucun envoi automatique. Relisez le texte avant de le partager.
            </p>
            <Button className="w-full" variant="outline" onClick={() => setProposal('')}>
              <PencilLine />
              {cell ? 'Saisir une réponse' : 'Coller la réponse JSON'}
            </Button>
          </>
        )}
      </div>
    )

  return (
    <div className="space-y-4">
      {cell ? (
        <label className="block font-medium">
          Cellule
          <select value={cell.id} className={field} onChange={(event) => select(event.target.value)}>
            {cells.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({languages[languageOf(c)]})
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-muted-foreground">
          Décrivez le résultat attendu. Vous pourrez relire les cellules avant de créer un carnet séparé.
        </p>
      )}
      <div>
        <div className="flex min-h-7 items-center justify-between gap-2">
          <label htmlFor={instructionId} className="font-medium">
            Consigne
          </label>
          {!instruction && (
            <Button
              variant="secondary"
              size="xs"
              className="h-7 gap-1.5 hover:bg-accent hover:text-accent-foreground"
              onClick={() => {
                setInstruction(example)
                text.current?.focus()
              }}
            >
              <TextQuote className="size-3.5" />
              Insérer l’exemple
            </Button>
          )}
        </div>
        <textarea
          id={instructionId}
          ref={text}
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          rows={5}
          maxLength={4000}
          placeholder={example}
          className={field}
        />
      </div>
      {cell && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1 accent-primary"
            checked={includeSource}
            disabled={!cell.source || cell.source.length > 24_000}
            onChange={(event) => setInclude(event.target.checked)}
          />
          {cell.source.length > 24_000
            ? 'Contenu trop long pour être joint.'
            : 'Joindre le contenu de la cellule'}
        </label>
      )}
      {!!allowed.length && (
        <label className="block font-medium">
          Destination
          <select
            className={field}
            value={provider ?? ''}
            onChange={(event) => setDestination(event.target.value as Provider | '')}
          >
            <option value="">Presse-papiers uniquement</option>
            {allowed.map((id) => (
              <option key={id} value={id}>
                {destinations[id]}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button className="w-full" disabled={!instruction.trim()} onClick={review}>
        {provider ? 'Vérifier avant envoi' : 'Préparer la consigne'}
        <ArrowRight />
      </Button>
      <div className="flex items-start gap-2 text-muted-foreground">
        <LockKeyhole className="mt-0.5 size-4 shrink-0" />
        <p>
          {provider
            ? cell
              ? 'Vous confirmerez l’envoi. Les résultats restent sur cet appareil.'
              : 'Seule votre consigne sera envoyée après confirmation. Aucune cellule ne sera jointe.'
            : 'Aucun contenu n’est envoyé à un modèle.'}
        </p>
      </div>
      <details className="group border-t pt-4">
        <summary className={disclosure}>
          Connecter un modèle
          <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" />
        </summary>
        <div className="mt-3 space-y-3 break-words text-muted-foreground">
          <p>Après configuration, redémarrez le serveur de Trame.</p>
          <p>
            <strong className="block">Ollama en local</strong>
            Démarrez Ollama avec <code>OLLAMA_NO_CLOUD=1</code>. Définissez{' '}
            <code>OLLAMA_ENABLED=true</code> et <code>OLLAMA_MODEL</code> dans Trame.
          </p>
          <p>
            <strong className="block">OpenRouter à distance</strong>
            Définissez <code>OPENROUTER_ENABLED=true</code>, <code>OPENROUTER_MODEL</code> et{' '}
            <code>OPENROUTER_API_KEY</code> côté serveur. Ne collez jamais de clé ici.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void providers.refetch()}
            disabled={providers.isFetching}
          >
            <RefreshCw />
            Actualiser les modèles
          </Button>
          <p role="status">
            {providers.isFetching
              ? 'Vérification…'
              : providers.isError
                ? 'API locale indisponible.'
                : allowed.length
                  ? 'Configuration détectée.'
                  : 'Aucun modèle configuré.'}
          </p>
        </div>
      </details>
    </div>
  )
}
