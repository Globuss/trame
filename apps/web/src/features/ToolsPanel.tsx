import * as ui from '@/components/ui/notebook'
import { useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Search, Network, SlidersHorizontal, Columns2, ArrowRight } from 'lucide-react'
import { toast } from 'sonner'
import { executionBlocks } from '@/lib/executionPlan'
import { linkedLabel, planExecution, type Cell } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { DialogFooter } from '@/components/ui/dialog'
import { asError, type Output, type Session } from '@/lib/session'
import { compareTables, type TableDiff, type ChangeGroup } from '@/lib/tableDiff'
import { buildReplacements, describeValue, references } from '@/lib/dynamic'
import { Glyph } from './Common'
import { PanelFrame } from './PanelFrame'
import { Modal } from './Panels'
import { types } from '@/lib/templates'
import { interactiveLabels } from '@/runners/application/capabilities'
import { KernelHelpNotice } from '@/runners/profileNotices'
import { KERNEL_IDLE_MS, KERNEL_LIFETIME_MS } from '@trame/execution-contract'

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
    <button className={ui.traceCard} onClick={click}>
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
  const { doc, results, baseline, interactive, environment } = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
  )
  const [heading, Icon] = headings[type]
  const shared = environment && interactiveLabels(environment)
  const found = doc.cells.filter((c) => c.name.includes(query) || c.source.includes(query))
  const changed = found.filter(
    (c) => !['data', 'chart', 'parameter', 'quality'].includes(c.type) && c.source.includes(query),
  )
  const act = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      toast.error(asError(e))
    }
  }
  return (
    <PanelFrame title={heading} icon={Icon} close={close}>
      {type === 'find' && (
        <>
          <p>Rechercher dans les noms et le contenu du carnet en respectant les majuscules.</p>
          <label className={ui.formField}>
            Rechercher
            <input
              autoFocus
              autoComplete="off"
              maxLength={500}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <label className={ui.formField + ' ' + 'my-3'}>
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
                (changed.length === 1 ? ' cellule' : ' cellules') +
                ' de texte ou de code seront remplacées, sans exécution. Les tableaux, réglages et noms sont exclus.'
              }
            >
              <div className="max-h-40 overflow-auto">
                {changed.map((c) => {
                  const count = c.source.split(query).length - 1
                  return (
                    <p key={c.id} className="text-sm break-all">
                      {count} occurrence{count > 1 ? 's' : ''} dans {c.name}
                    </p>
                  )
                })}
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
          <Graph doc={doc} results={results} jump={jump} />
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
              .map((c) => (
                <Comparison
                  key={c.id}
                  c={c}
                  before={baseline.results[c.id]}
                  after={results[c.id]}
                  jump={jump}
                />
              ))}
          {baseline &&
            Object.keys(baseline.results)
              .filter((id) => !doc.cells.some((c) => c.id === id))
              .map((id) => <p key={id}>La cellule « {baseline.names[id]} » a été retirée.</p>)}
        </>
      )}
      {type === 'engine' && (
        <>
          <p>
            Le choix s’applique uniquement à ce carnet et à cette session. Changer de mode efface les
            résultats et les variables.
          </p>
          <button
            className={ui.traceCard}
            aria-pressed={!interactive}
            onClick={() => {
              if (interactive) session.setInteractive(false)
            }}
          >
            Reproductible{' '}
            <small>Chaque calcul repart de zéro et reçoit uniquement ses entrées liées.</small>
          </button>
          <button
            className={ui.traceCard}
            disabled={!!environment && !shared}
            aria-pressed={interactive}
            onClick={() => {
              if (!interactive) session.setInteractive(true)
            }}
          >
            Interactif{' '}
            <small>
              {environment
                ? shared
                  ? 'Mémoire partagée entre cellules du même langage (' +
                    shared +
                    '). Les autres moteurs restent isolés.'
                  : 'Ce profil fonctionne uniquement en mode reproductible.'
                : 'Les cellules d’un même langage partagent leurs variables en mémoire. SQLite conserve les tables créées.'}
            </small>
          </button>
          {(!environment || environment.pythonSessionFunctions) && (
            <p>
              En mode interactif, tapez <kbd>@</kbd> dans une cellule TypeScript ou JavaScript pour
              appeler une fonction Python avec ses imports et ses variables. La fonction peut modifier la
              mémoire de la session Python.
            </p>
          )}
          {environment && shared && (
            <>
              <p>
                La session interactive expire après {KERNEL_IDLE_MS / 60_000} minutes d’inactivité ou au
                bout de {KERNEL_LIFETIME_MS / 60_000} minutes. Une erreur de code peut laisser des
                variables modifiées en mémoire.
              </p>
              <KernelHelpNotice profile={environment} />
            </>
          )}
          {interactive && (
            <>
              <p>
                Les variables partagées ne figurent pas dans le graphe. Une exécution complète redémarre
                les moteurs. Quitter le carnet termine la session interactive.
              </p>
              {!environment && (
                <p>
                  Une erreur de calcul réinitialise le langage concerné. En JavaScript et TypeScript,
                  préférez une affectation ou <code>var</code> si vous comptez rejouer la cellule.
                  Terminez les transactions SQLite dans la cellule qui les ouvre.
                </p>
              )}
              <Button variant="outline" onClick={() => session.setInteractive(true)}>
                Redémarrer les moteurs
              </Button>
            </>
          )}
          <h3>Python</h3>
          <p>
            Dans le navigateur et le profil Analyse fourni, NumPy et pandas se chargent localement avec{' '}
            <code>import numpy as np</code> ou <code>import pandas as pd</code>. Pour réutiliser un
            DataFrame, laissez-le en dernière expression. Ajoutez <code>.reset_index()</code> pour
            conserver son index.
          </p>
          <h3>Moteurs SQL</h3>
          <p>
            Choisissez le moteur à la création de la requête ou dans les réglages de la cellule. SQLite
            est le moteur par défaut.
          </p>
          <p>
            DuckDB traite les fichiers liés dans l’environnement choisi. Chaque requête utilise une
            nouvelle instance, même en mode interactif.
          </p>
        </>
      )}
    </PanelFrame>
  )
}
function previewValue(value: unknown) {
  if (value === undefined) return 'absent'
  const text = JSON.stringify(value)
  return text.length > 72 ? text.slice(0, 44) + '…' + text.slice(-27) : text
}

type ChangeKind = 'added' | 'removed' | 'modified'
const labels = {
  added: ['Ajouts', 'text-primary'],
  removed: ['Suppressions', 'text-destructive'],
  modified: ['Modifications', 'text-foreground'],
} as const

function Preview({ group, kind, column }: { group: ChangeGroup; kind: ChangeKind; column?: string }) {
  if (!group.count) return null
  return (
    <div className="space-y-1">
      <strong className={labels[kind][1]}>{labels[kind][0]}</strong>
      {group.rows.map((row, i) => (
        <div key={i} className="rounded-md bg-muted px-2.5 py-2 leading-5">
          {column && (
            <div className="font-medium">
              {column} = {previewValue(row.key)}
            </div>
          )}
          {row.fields.map(({ name, before, after }) => (
            <div key={name}>
              <span className="mr-2 text-muted-foreground">{name}</span>{' '}
              {kind !== 'added' && <span>{previewValue(before)}</span>}
              {kind === 'modified' && <span aria-label="devient"> → </span>}
              {kind !== 'removed' && <span>{previewValue(after)}</span>}
            </div>
          ))}
          {row.omitted > 0 && (
            <span className="text-muted-foreground">
              + {row.omitted} autre{row.omitted > 1 ? 's' : ''} champ{row.omitted > 1 ? 's' : ''}
            </span>
          )}
        </div>
      ))}
      {group.count > group.rows.length && (
        <p className="text-muted-foreground">
          {group.rows.length} lignes affichées sur {group.count}
        </p>
      )}
    </div>
  )
}

function TableComparison({
  diff,
  name,
  choose,
}: {
  diff: TableDiff
  name: string
  choose: (key: string) => void
}) {
  const { options, key, issue, changes, suggestion } = diff
  return (
    <div className="mb-4 space-y-2 border-l border-input pl-3 text-xs leading-5">
      {!!options.length && (
        <Select
          label="Clé de comparaison"
          aria-label={'Clé de comparaison de ' + name}
          value={key ?? ''}
          onValueChange={choose}
          options={[
            ...(key && !options.some((opt) => opt.name === key)
              ? [{ value: key, disabled: true, label: 'Colonne « ' + key + ' » absente' }]
              : []),
            ...options.map((opt) => ({
              value: opt.name,
              label: opt.name + (opt.issue ? ' (' + opt.issue + ')' : ''),
            })),
          ]}
        />
      )}
      {issue && (
        <p role="status" className="text-destructive">
          {issue}
        </p>
      )}
      {suggestion && <p className="text-muted-foreground">{suggestion}</p>}
      {changes && (
        <>
          <p role="status" className="text-muted-foreground tabular-nums">
            {changes.added.count} ajout{changes.added.count > 1 ? 's' : ''}, {changes.removed.count}{' '}
            suppression{changes.removed.count > 1 ? 's' : ''} et {changes.modified.count} modification
            {changes.modified.count > 1 ? 's' : ''}
          </p>
          <Preview group={changes.added} kind="added" column={key} />
          <Preview group={changes.removed} kind="removed" column={key} />
          <Preview group={changes.modified} kind="modified" column={key} />
        </>
      )}
    </div>
  )
}

function Comparison({
  c,
  before,
  after,
  jump,
}: {
  c: Cell
  before?: Output
  after?: Output
  jump: Props['jump']
}) {
  const [selected, choose] = useState<string>()
  const ready = !!after && !after.stale && !after.error
  const a = before?.value,
    b = after?.value
  const mixed = !!before && ready && !!before.view !== !!after.view
  const table = useMemo(
    () => (ready && !mixed ? compareTables(a, b, selected) : null),
    [a, b, ready, mixed, selected],
  )
  const delta =
    typeof a === 'number' && typeof b === 'number'
      ? b - a
      : Array.isArray(a) && Array.isArray(b)
        ? b.length - a.length
        : 0
  return (
    <>
      <Tile c={c} click={() => jump(c.id)}>
        <small>
          {before?.view && 'Aperçu de '}
          {before ? describeValue(a) : 'Nouveau'} → {ready && after.view && 'Aperçu de '}
          {ready ? describeValue(b) : after?.error ? 'Erreur' : 'À relancer'}
        </small>
        {ready && before && !table && !mixed && (
          <small>
            {JSON.stringify(a) === JSON.stringify(b) && before.stdout === after.stdout
              ? 'Identique'
              : 'Modifié'}
            {delta !== 0 && (
              <span className="ml-2">
                {delta > 0 ? '+' : ''}
                {delta}
              </span>
            )}
          </small>
        )}
        {table && before?.stdout !== after?.stdout && <small>Texte affiché modifié</small>}
        {linkedLabel(c) && <small>Aperçu {linkedLabel(c)} limité aux 50 premières lignes.</small>}
        {mixed ? (
          <small>Impossible de comparer un aperçu à un résultat complet.</small>
        ) : (
          before?.view && ready && <small>La comparaison porte uniquement sur les deux aperçus.</small>
        )}
      </Tile>
      {table && <TableComparison diff={table} name={c.name} choose={choose} />}
    </>
  )
}

function Graph({
  doc,
  results,
  jump,
}: Pick<ReturnType<Session['snapshot']>, 'doc' | 'results'> & Pick<Props, 'jump'>) {
  const lookup = new Map(doc.cells.map((c) => [c.id, c]))
  const blocks = executionBlocks(doc)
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
          <section key={level}>
            <h3>{level ? 'Étape ' + level : 'Sources et calculs indépendants'}</h3>
            {order
              .filter((id) => levels.get(id) === level)
              .map((id) => {
                const c = lookup.get(id)!
                const inputs = c.type === 'markdown' ? references(doc, c.source) : c.dependsOn
                const r = results[id]
                return (
                  <div key={id} className="relative mb-4 border-l border-input pl-3">
                    {inputs.map((i) => (
                      <button
                        key={i}
                        className="inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1 text-xs wrap-anywhere text-primary hover:bg-paper"
                        onClick={() => jump(i)}
                      >
                        {lookup.get(i)?.name}
                        <ArrowRight size={12} />
                      </button>
                    ))}
                    <Tile c={c} click={() => jump(id)}>
                      <small>
                        {types[c.type]}
                        {blocks.has(id) ? (
                          <span className="ml-2">{c.disabled ? 'Désactivée' : 'Calcul suspendu'}</span>
                        ) : (
                          c.type !== 'markdown' && (
                            <span className="ml-2">
                              {r?.stale
                                ? 'À relancer'
                                : r?.error
                                  ? 'Erreur'
                                  : r
                                    ? r.ms + ' ms'
                                    : 'Non calculé'}
                            </span>
                          )
                        )}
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
