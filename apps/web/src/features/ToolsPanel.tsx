import { useState, type ReactNode } from 'react'
import { X, Search, Network, SlidersHorizontal, Columns2, ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { planExecution, type Cell } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { asError, type Session } from '@/lib/session'
import { buildReplacements, describeValue, references } from '@/lib/dynamic'
import { Glyph, IconButton } from './Common'
import { Modal } from './Panels'
import { types } from '@/lib/templates'

export type ExtraPanel = 'find' | 'graph' | 'compare' | 'engine'
type Props = { type: ExtraPanel; session: Session; close: () => void; jump: (id: string) => void }
const headings = {
  find: ['Rechercher', Search],
  graph: ['Dépendances', Network],
  compare: ['Comparer les résultats', Columns2],
  engine: ['Mode de calcul', SlidersHorizontal],
} as const
function Tile({ c, children, click }: { c: Cell; children?: ReactNode; click: () => void }) {
  return (
    <button className="trace-card" onClick={click}>
      <span className="flex items-center gap-2">
        <Glyph type={c.type} />
        {c.name}
      </span>
      {children}
    </button>
  )
}
export function ToolsPanel({ type, session, close, jump }: Props) {
  const [query, search] = useState('')
  const [replace, setReplace] = useState('')
  const [confirm, ask] = useState(false)
  const { doc, results, baseline, interactive } = session.snapshot()
  const [heading, Icon] = headings[type]
  const found = doc.cells.filter((c) => c.name.includes(query) || c.source.includes(query))
  const changed = found.filter(
    (c) => !['data', 'chart', 'parameter'].includes(c.type) && c.source.includes(query),
  )
  const act = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      toast.error(asError(e))
    }
  }
  return (
    <div className="inspector">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2">
          <Icon size={16} />
          {heading}
        </h2>
        <IconButton label="Fermer le panneau" onClick={close}>
          <X />
        </IconButton>
      </div>
      {type === 'find' && (
        <>
          <p>Rechercher dans les noms et le contenu du carnet en respectant les majuscules.</p>
          <label className="form-field">
            Rechercher
            <input
              autoFocus
              autoComplete="off"
              maxLength={500}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <label className="form-field my-3">
            Remplacer par
            <input
              autoComplete="off"
              maxLength={1000}
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
            />
          </label>
          <Button
            variant="outline"
            disabled={!query || !changed.length || query === replace}
            onClick={() => ask(true)}
          >
            Remplacer dans le texte et le code
          </Button>
          {!!query && (
            <p>
              {found.length} cellule{found.length > 1 ? 's' : ''} trouvée{found.length > 1 ? 's' : ''}
            </p>
          )}
          {query &&
            found.map((c) => {
              const i = c.source.indexOf(query)
              return (
                <Tile key={c.id} c={c} click={() => jump(c.id)}>
                  {i >= 0 && (
                    <small>
                      …{c.source.slice(Math.max(0, i - 24), i)}
                      <mark>{query}</mark>
                      {c.source.slice(i + query.length, i + query.length + 32)}…
                    </small>
                  )}
                </Tile>
              )
            })}
          {confirm && (
            <Modal
              close={() => ask(false)}
              title="Remplacer dans le carnet ?"
              body={
                'Les occurrences exactes dans ' +
                changed.length +
                ' cellules de texte ou de code seront remplacées, sans exécution. Les tableaux, réglages et noms sont exclus.'
              }
            >
              <div className="max-h-40 overflow-auto">
                {changed.map((c) => (
                  <p key={c.id} className="text-sm break-all">
                    {c.name} · {c.source.split(query).length - 1}
                  </p>
                ))}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => ask(false)}>
                  Annuler
                </Button>
                <Button
                  onClick={() =>
                    act(() => {
                      session.dispatch({
                        type: 'replace',
                        changes: buildReplacements(doc, query, replace),
                      })
                      ask(false)
                      toast.success('Remplacement effectué. Vous pouvez l’annuler en une fois.')
                    })
                  }
                >
                  Tout remplacer
                </Button>
              </DialogFooter>
            </Modal>
          )}
        </>
      )}
      {type === 'graph' && (
        <>
          <p>
            Les flèches relient chaque étape à ses entrées déclarées. Sélectionnez une cellule pour la
            retrouver.
          </p>
          {interactive && <p>Les variables partagées du mode interactif restent hors de ce graphe.</p>}
          <Graph session={session} jump={jump} />
        </>
      )}
      {type === 'compare' && (
        <>
          <p>
            {baseline
              ? 'Référence prise à ' +
                new Date(baseline.time).toLocaleTimeString('fr-FR') +
                '. Les deux résultats restent en mémoire dans cet onglet.'
              : 'Gardez les résultats actuels en mémoire. Modifiez une entrée puis relancez les calculs pour voir les différences.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => act(() => session.capture())}>
              {baseline ? 'Actualiser la référence' : 'Prendre une référence'}
            </Button>
            {baseline && (
              <Button size="sm" variant="outline" onClick={() => session.forget()}>
                Oublier
              </Button>
            )}
          </div>
          {baseline &&
            doc.cells
              .filter((c) => c.type !== 'markdown')
              .map((c) => {
                const before = baseline.results[c.id],
                  after = results[c.id]
                const ok = after && !after.stale && !after.error
                const a = before?.value,
                  b = after?.value
                const delta =
                  typeof a === 'number' && typeof b === 'number'
                    ? b - a
                    : Array.isArray(a) && Array.isArray(b)
                      ? b.length - a.length
                      : null
                const same =
                  ok &&
                  before &&
                  JSON.stringify(a) === JSON.stringify(b) &&
                  before.stdout === after.stdout
                return (
                  <Tile key={c.id} c={c} click={() => jump(c.id)}>
                    <small>
                      {before ? describeValue(a) : 'Nouveau'} →{' '}
                      {ok ? describeValue(b) : after?.error ? 'Erreur' : 'À relancer'}
                    </small>
                    {ok && before && (
                      <small>
                        {same ? 'Identique' : 'Modifié'}
                        {delta !== null && delta !== 0 ? ' · ' + (delta > 0 ? '+' : '') + delta : ''}
                      </small>
                    )}
                    {ok && before && !same && Array.isArray(a) && Array.isArray(b) && (
                      <small>
                        {
                          Array.from(
                            { length: Math.max(a.length, b.length) },
                            (_, i) => JSON.stringify(a[i]) !== JSON.stringify(b[i]),
                          ).filter(Boolean).length
                        }{' '}
                        positions différentes
                      </small>
                    )}
                  </Tile>
                )
              })}
          {baseline &&
            Object.keys(baseline.results)
              .filter((id) => !doc.cells.some((c) => c.id === id))
              .map((id) => <p key={id}>{baseline.names[id]} · retirée</p>)}
        </>
      )}
      {type === 'engine' && (
        <>
          <p>
            Le choix s’applique uniquement à ce carnet et à cette session. Changer de mode efface les
            résultats et les variables.
          </p>
          <button
            className="trace-card"
            aria-pressed={!interactive}
            onClick={() => {
              if (interactive) session.setInteractive(false)
            }}
          >
            Reproductible{' '}
            <small>Chaque calcul repart de zéro et reçoit uniquement ses entrées liées.</small>
          </button>
          <button
            className="trace-card"
            aria-pressed={interactive}
            onClick={() => {
              if (!interactive) session.setInteractive(true)
            }}
          >
            Interactif{' '}
            <small>
              Les cellules d’un même langage partagent leurs variables en mémoire. SQLite conserve les
              tables créées. Une exécution complète redémarre les moteurs.
            </small>
          </button>
          {interactive && (
            <>
              <p>
                Les variables partagées ne figurent pas dans le graphe. Une erreur de calcul réinitialise
                le langage concerné. Quitter le carnet termine la session interactive.
              </p>
              <p>
                En JavaScript et TypeScript, préférez une affectation ou <code>var</code> si vous comptez
                rejouer la cellule. Terminez les transactions SQLite dans la cellule qui les ouvre.
              </p>
              <Button variant="outline" onClick={() => session.setInteractive(true)}>
                Redémarrer les moteurs
              </Button>
            </>
          )}
          <h3>Moteurs SQL</h3>
          <p>
            Choisissez le moteur à la création de la requête ou dans les réglages de la cellule. SQLite
            est le moteur par défaut.
          </p>
          <p>
            DuckDB analyse les données en mémoire. Il se charge localement à la demande, sans extension à
            installer. Chaque requête utilise une instance isolée, même en mode interactif.
          </p>
        </>
      )}
    </div>
  )
}
function Graph({ session, jump }: { session: Session; jump: (id: string) => void }) {
  const { doc, results } = session.snapshot()
  const lookup = new Map(doc.cells.map((c) => [c.id, c]))
  const order = [
    ...planExecution(doc),
    ...doc.cells.filter((c) => c.type === 'markdown').map((c) => c.id),
  ]
  const levels = new Map<string, number>()
  for (const id of order) {
    const c = lookup.get(id)!
    const inputs = c.type === 'markdown' ? references(doc, c.source) : c.dependsOn
    levels.set(id, Math.max(-1, ...inputs.map((i) => levels.get(i) ?? 0)) + 1)
  }
  return (
    <>
      {Array.from(new Set(levels.values()))
        .sort((a, b) => a - b)
        .map((level) => (
          <section key={level} className="graph-level">
            <h3>{level ? 'Étape ' + level : 'Sources et calculs indépendants'}</h3>
            {order
              .filter((id) => levels.get(id) === level)
              .map((id) => {
                const c = lookup.get(id)!
                const inputs = c.type === 'markdown' ? references(doc, c.source) : c.dependsOn
                const r = results[id]
                return (
                  <div key={id} className="graph-node">
                    {inputs.map((i) => (
                      <button key={i} className="graph-input" onClick={() => jump(i)}>
                        {lookup.get(i)?.name}
                        <ArrowRight size={12} />
                      </button>
                    ))}
                    <Tile c={c} click={() => jump(id)}>
                      <small>
                        {types[c.type]}
                        {c.type !== 'markdown'
                          ? ' · ' +
                            (r?.stale
                              ? 'À relancer'
                              : r?.error
                                ? 'Erreur'
                                : r
                                  ? r.ms + ' ms'
                                  : 'Non calculé')
                          : ''}
                      </small>
                    </Tile>
                  </div>
                )
              })}
          </section>
        ))}
    </>
  )
}
