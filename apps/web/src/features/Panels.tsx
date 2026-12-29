import { shortcutText } from '@/lib/shortcuts'
import * as ui from '@/components/ui/notebook'
import type { ReactNode } from 'react'
import { Clock3, GitFork, ArrowDown, History, ChevronRight } from 'lucide-react'
import { executionBlocks } from '@/lib/executionPlan'
import { linkedLabel, planExecution } from '@trame/domain'
import {
  ConditionalDialog,
  DialogClose,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import { Glyph } from './Common'
import { PanelFrame } from './PanelFrame'
import { type Session } from '@/lib/session'
import { types } from '@/lib/templates'
import { KERNEL_IDLE_MS } from '@trame/execution-contract'

export function Modal({
  title,
  body,
  close,
  dismissible = true,
  children,
}: {
  title: string
  body: string
  close: () => void
  dismissible?: boolean
  children?: ReactNode
}) {
  return (
    <ConditionalDialog onClose={close} dismissible={dismissible}>
      <DialogContent className={ui.modal} showCloseButton={dismissible}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{body}</DialogDescription>
        {children}
      </DialogContent>
    </ConditionalDialog>
  )
}
export function Inspector({
  state,
  id,
  close,
  jump,
  clear,
  registry,
  explore,
}: {
  state: ReturnType<Session['snapshot']>
  id?: string
  close: () => void
  jump: (id: string) => void
  clear: () => void
  registry: Session['registry']
  explore: (id: string) => void
}) {
  const { doc, results, log } = state
  const get = (i: string) => doc.cells.find((c) => c.id === i)
  const cell = id ? get(id) : undefined
  const blocks = cell && executionBlocks(doc)
  const version = cell ? registry.latest(cell.id) : undefined
  const mutation = version?.mutation
  const downstream = cell ? doc.cells.filter((c) => c.dependsOn.includes(cell.id)) : []
  const upstream = cell
    ? planExecution(doc, cell.id).filter((input) => input !== cell.id && !cell.dependsOn.includes(input))
    : []
  const link = (i: string) => {
    const c = get(i)!
    const r = results[i]
    const recorded =
      version?.inputs.filter((input) => input.cellId === i).map((input) => input.revision) ?? []
    return (
      <button key={i} onClick={() => jump(i)} className={ui.traceCard}>
        <span className="flex items-center gap-2">
          <Glyph type={c.type} />
          <span className="min-w-0 truncate font-mono">{c.name}</span>
          <ChevronRight className="ml-auto size-4 text-muted-foreground" />
        </span>
        <small>
          {c.lakeId ? 'Table' : (linkedLabel(c) ?? types[c.type])}{' '}
          <span className="ml-2">
            {c.disabled
              ? 'Désactivée'
              : blocks?.has(i)
                ? 'Calcul suspendu'
                : r?.stale
                  ? 'À relancer'
                  : r?.error
                    ? 'En erreur'
                    : c.lakeId && r?.lake
                      ? 'Version ' + r.lake.version
                      : r?.revision
                        ? 'Résultat n° ' + r.revision
                        : 'À exécuter'}
          </span>
        </small>
        {version?.lake && version.lake.tableId === c.lakeId ? (
          <small>
            {version.lake.previousVersion
              ? 'Dernier calcul sur les versions ' +
                version.lake.previousVersion +
                ' et ' +
                version.lake.version
              : 'Dernier calcul sur la table en version ' + version.lake.version}
          </small>
        ) : recorded.length > 1 ? (
          <small>Dernier calcul avec les résultats {recorded.map((n) => 'n° ' + n).join(', ')}</small>
        ) : (
          recorded.length === 1 &&
          recorded[0] !== r?.revision && <small>Dernier calcul avec le résultat n° {recorded[0]}</small>
        )}
      </button>
    )
  }
  return (
    <PanelFrame title={cell ? 'Dépendances' : 'Journal'} icon={cell ? GitFork : Clock3} close={close}>
      {cell ? (
        <>
          <h3>{mutation?.tableId === cell.id ? 'Entrées de la cellule' : 'Données utilisées'}</h3>
          {cell.dependsOn.length ? (
            cell.dependsOn.map(link)
          ) : (
            <p>Cette cellule ne dépend d’aucune autre cellule.</p>
          )}
          {!!upstream.length && (
            <details className="mb-3">
              <Summary leading className="text-xs text-primary">
                Étapes précédentes ({upstream.length})
              </Summary>
              {upstream.map(link)}
            </details>
          )}
          <ArrowDown className="mx-auto my-2 size-4 text-muted-foreground" />
          <div className="rounded-lg border border-ring/30 bg-active p-3">
            <div className="mb-1 text-xs text-accent-foreground">Cellule sélectionnée</div>
            <b className="flex items-center gap-2 font-mono text-heading">
              <Glyph type={cell.type} />
              {cell.name}
            </b>
            <p className="mt-1 text-xs text-subtle">
              {results[cell.id]?.stale
                ? 'Résultat à actualiser'
                : results[cell.id]?.error
                  ? 'Dernier calcul en erreur'
                  : (version?.summary ?? 'À exécuter')}
            </p>
            {mutation?.tableId === cell.id && (
              <p className="mt-1 text-xs text-subtle">
                {mutation.operation} du résultat n° {mutation.previousRevision} au n° {mutation.revision}{' '}
                par <code className="text-heading">{mutation.writerName}</code> (résultat n°{' '}
                {mutation.writerRevision})
              </p>
            )}
            {version && (
              <Button variant="outline" className="mt-3" size="sm" onClick={() => explore(cell.id)}>
                <History />
                Voir le résultat n° {version.revision}
              </Button>
            )}
          </div>
          <ArrowDown className="mx-auto mt-3 size-4 text-muted-foreground" />
          <h3>Cellules qui utilisent ce résultat</h3>
          {downstream.length ? (
            downstream.map((c) => link(c.id))
          ) : (
            <p>Aucune autre cellule de calcul liée.</p>
          )}
          {state.interactive && <p>Les variables internes des moteurs ne sont pas suivies ici.</p>}
        </>
      ) : (
        <>
          <p>
            Cette session uniquement. Les événements ne contiennent ni le code ni les valeurs calculées.
          </p>
          {!log.length ? (
            <div className={ui.traceCard}>
              Les prochaines modifications et exécutions apparaîtront ici.
            </div>
          ) : (
            log.map((e, i) => (
              <div
                className="flex items-baseline gap-3 border-b py-2.5 font-medium [&_small]:block [&_small]:text-xs [&_small]:font-normal [&_small]:text-muted-foreground [&_time]:font-mono [&_time]:text-caption [&_time]:text-muted-foreground"
                key={i}
              >
                <time>{new Date(e.at).toLocaleTimeString('fr-FR')}</time>
                <div>
                  {e.type}
                  <small>
                    {e.id && get(e.id)?.name}
                    {e.ms !== undefined && <span className="ml-2">{e.ms} ms</span>}
                  </small>
                </div>
              </div>
            ))
          )}
          <Button variant="outline" className="mt-4" onClick={clear}>
            Effacer les résultats et le journal
          </Button>
        </>
      )}
    </PanelFrame>
  )
}
function PrivacyGuide() {
  return (
    <>
      <h3>Historique des résultats</h3>
      <p>
        Chaque calcul réussi laisse un résultat en mémoire. Les valeurs les plus anciennes sont retirées
        au-delà de 16 Mio par carnet. « Effacer les résultats » vide aussi ce registre, y compris les
        résultats des cellules supprimées. L’export des métadonnées contient les noms des cellules, les
        dates et les liens entre calculs. La trace des appels entre langages reste dans cet onglet. Elle
        indique le nombre d’appels réussis et les types du dernier échange, sans recopier les valeurs.
      </p>
      <h3>Historique du carnet</h3>
      <p>
        Dans « Outils du carnet », ouvrez « Historique du carnet » pour enregistrer une copie dans ce
        navigateur (IndexedDB). Activez « Brouillon automatique » pour sauvegarder ce carnet après une
        pause de frappe. Chaque copie inclut les données intégrées et les paramètres, sans les résultats.
        Toute personne utilisant ce profil peut la consulter. Vous pouvez la supprimer dans ce panneau.
        Effacer les données du site peut aussi supprimer vos sauvegardes.
      </p>
      <h3>Fichiers partagés</h3>
      <p>
        Les exports du carnet incluent les données intégrées. Les fichiers liés restent à part. Un modèle
        vide les cellules de données, mais conserve les paramètres, le code et les notes. Vérifiez ces
        contenus avant de partager le fichier.
      </p>
      <h3>Exécution locale</h3>
      <p>
        Le navigateur exécute le code avec une limite de 30 secondes par cellule. En mode interactif, les
        variables et les tables peuvent rester accessibles aux calculs suivants du même langage. Avec
        Podman, le serveur reçoit le code des cellules exécutées et leurs entrées, y compris les fichiers
        liés complets dès l’aperçu. Par défaut, il supprime les copies en fin de calcul. Les profils avec
        réutilisation conservent le dernier lot pour DuckDB et, si disponible, Python en mode
        reproductible. Il expire à la fermeture du carnet ou après {KERNEL_IDLE_MS / 60_000} minutes
        d’inactivité. Un arrêt brutal peut laisser des fichiers temporaires. N’exécutez que du code de
        confiance.
      </p>
      <p>
        Pour transmettre une vue DuckDB à Python, activez « Utiliser comme vue » dans les réglages SQL.
        En mode reproductible, insérez la vue avec @ dans la cellule Python. DuckDB relit la requête.
        Avec DuckLake, la vue conserve la version choisie pour ce calcul. Pour figer la lecture, indiquez
        par exemple <code>FROM ventes@v1</code> dans la requête de la vue. Python reçoit son résultat
        complet dans un Parquet temporaire en lecture seule. Le serveur supprime ce fichier en fin de
        calcul.
      </p>
      <p>
        La détection du langage reste dans le navigateur. En mode interactif avec Podman, les suggestions
        du moteur actif et la documentation sont demandées uniquement avec{' '}
        <kbd>{shortcutText('completion')}</kbd>. Le serveur local reçoit alors le nom à compléter.
      </p>
      <h3>Assistant</h3>
      <p>
        Vérifiez le texte et les éléments joints avant de confirmer l’envoi à un modèle. Ollama
        fonctionne localement. Avec OpenRouter, des fournisseurs externes reçoivent le contenu partagé et
        peuvent facturer la demande.
      </p>
    </>
  )
}

const shortcuts = [
  ['commands', 'Chercher une commande ou une cellule'],
  ['undo', 'Annuler la dernière modification'],
  ['redo', 'Rétablir la modification annulée'],
  ['cell', 'Exécuter la cellule ou terminer la note'],
  ['insert', 'Insérer une note juste après la cellule'],
  ['completion', 'Afficher les suggestions'],
  ['format', 'Formater le code de la cellule'],
  ['source', 'Aller à la cellule source de la référence sous le curseur'],
  ['find', 'Rechercher et remplacer dans les notes et le code'],
  ['run', 'Tout exécuter ou actualiser en mode Application'],
  ['refresh', 'Actualiser les calculs manquants, périmés ou en erreur'],
  ['share', 'Partager et exporter le carnet'],
  ['bold', 'Mettre en gras dans une note'],
  ['italic', 'Mettre en italique dans une note'],
  ['link', 'Insérer ou modifier un lien dans une note'],
] as const

function QuickGuide() {
  return (
    <>
      <h3>Analyser un fichier</h3>
      <p>
        Importez un fichier CSV, TSV, Parquet, JSON, JSON Lines, GeoJSON, Excel ou SQLite. Sélectionnez
        les tableaux et vérifiez les titres. Choisissez « Interroger en SQL » sous le tableau, puis un
        calcul, un regroupement ou un filtre. La requête s’insère dans une cellule modifiable. Tapez{' '}
        <kbd>@</kbd> après JOIN pour lier une autre table. Pour un fichier lié, la requête porte sur
        toutes ses lignes. L’historique conserve seulement l’aperçu et les résultats des calculs.
      </p>
      <h3>Choisir les données à lire en SQL</h3>
      <p>
        Sous la cellule SQL, ouvrez « Choisir les données à lire ». Par défaut, la requête suit les
        données les plus récentes. Vous pouvez aussi fixer un numéro dans la liste ou écrire{' '}
        <code>FROM ventes@v2</code>.
      </p>
      <p>
        Pour une table avec « Historique des données », ce numéro désigne la version 2 du serveur local.
        Pour un résultat en mémoire, il désigne le résultat n° 2 dans cet onglet. Pour conserver ce
        tableau, ouvrez « Variables », sélectionnez le résultat puis « Copier dans le carnet ».
      </p>
      <h3>Écrire et convertir</h3>
      <p>
        Double-cliquez sur une note. Sa barre permet de choisir un titre, de mettre en gras, de créer une
        liste ou de citer une valeur. Cliquez sur « Aperçu » pour contrôler le rendu. Tapez <kbd>/</kbd>{' '}
        au début d’une cellule vide puis choisissez une commande, par exemple <kbd>/sql</kbd> ou{' '}
        <kbd>/param</kbd>. Si vous collez un tableau avec ses titres dans une nouvelle note, Trame
        propose de l’importer.
      </p>
      <h3>Désactiver une cellule</h3>
      <p>
        Dans ses options, choisissez « Désactiver la cellule ». Les calculs qui utilisent sa valeur en
        direct sont suspendus. Les autres continuent. « Réactiver » rend la cellule disponible sans
        lancer le calcul. En mode interactif, la désactivation d’une cellule de calcul réinitialise la
        mémoire partagée.
      </p>
      <h3>Relier les calculs</h3>
      <p>
        Dans le code, tapez <kbd>@</kbd> puis sélectionnez une entrée. Son nom devient une variable en
        Python, R, JavaScript ou TypeScript. En SQL, un tableau devient une table et un paramètre
        s’insère sous forme de sous-requête. Dans l’éditeur, les valeurs liées sont en bleu et les
        fonctions liées en vert. Survolez une référence pour voir son origine ou placez le curseur dessus
        et appuyez sur <kbd>F12</kbd> pour rejoindre la cellule.
      </p>
      <p>
        En Rust, choisissez un profil Podman avec Rust dans « Environnement ». Tapez <kbd>@</kbd> puis
        choisissez une entrée pour insérer, par exemple, <code>inputs["ventes"]</code>. Terminez par une
        expression sans point-virgule. Utilisez <code>json!</code> pour renvoyer un tableau ou un objet.
      </p>
      <h3>Appeler une fonction Rust depuis JavaScript ou TypeScript</h3>
      <p>
        Dans une cellule Rust nommée <code>finance</code>, exécutez{' '}
        <code>{'pub fn double(n: i32) -> i32 { n * 2 }'}</code>. Dans une cellule JavaScript ou
        TypeScript, tapez <code>finance.</code> puis sélectionnez <code>double</code> pour lier la
        fonction. L’appel <code>finance.double(21)</code> renvoie 42.
      </p>
      <p>
        Pour récupérer la valeur de la cellule Rust, choisissez son nom avec <kbd>@</kbd>. Une cellule
        qui utilise ses fonctions ne reçoit pas aussi sa valeur.
      </p>
      <h3>Afficher un résultat dans une note</h3>
      <p>
        Tapez <kbd>@</kbd> ou cliquez sur « Valeur ». Une requête qui renvoie une seule case affiche
        directement sa valeur avec <code>{'{{total}}'}</code>. Pour les autres tableaux, vous obtenez le
        nombre de lignes. Dans « Valeur », choisissez une colonne et une ligne pour citer un montant
        précis. Par exemple, <code>{'{{ventes[0].montant}}'}</code> lit la première ligne et{' '}
        <code>{'{{ventes.length}}'}</code> compte les lignes.
      </p>
      <h3>Retrouver une valeur ou une fonction</h3>
      <p>
        Ouvrez « Variables » ou choisissez « Voir les résultats » dans le menu du tableau ou du
        graphique. Pour appeler une fonction Python depuis TypeScript ou JavaScript, exécutez sa
        définition puis sélectionnez la fonction avec <kbd>@</kbd> dans la cellule d’appel. Par défaut,
        la fonction doit être autonome. Pour utiliser ses imports et ses variables, activez le mode
        interactif dans le navigateur ou avec le profil Jupyter, puis exécutez le carnet dans l’ordre.
      </p>
      <h3>Lire ou utiliser le carnet</h3>
      <p>
        La lecture masque le code. En mode Application, vous pouvez aussi changer un fichier ou modifier
        un paramètre, puis actualiser les résultats. « Partager → Application Trame » prépare un fichier
        à ouvrir directement dans cette vue. « Rapport PDF » permet de choisir les sections à imprimer.
      </p>
      <h3>Comparer deux essais</h3>
      <p>
        Après un calcul, ouvrez « Comparer les résultats » et choisissez « Prendre une référence ».
        Changez un paramètre et relancez le calcul. Pour un tableau, choisissez une clé unique, par
        exemple le numéro de commande. La référence reste dans l’onglet.
      </p>
      <h3>Choisir le mode de calcul</h3>
      <p>
        Dans « Environnement », choisissez le navigateur ou un profil Podman proposé par votre serveur
        local. Par défaut, chaque calcul repart de zéro avec ses entrées déclarées. Dans « Outils du
        carnet », ouvrez « Mode de calcul » pour activer le mode interactif sur les moteurs compatibles.
        Les cellules d’un même langage partagent alors leurs variables. Comme les liens implicites ne
        sont pas suivis, une actualisation redémarre les moteurs et relance tout.
      </p>
      <h3>Conserver son travail</h3>
      <p>
        Exportez le carnet en JSON pour le rouvrir ailleurs. Dans « Outils du carnet », ouvrez «
        Historique du carnet » pour enregistrer une copie, la comparer au carnet courant ou la rouvrir.
      </p>
      <h3>Raccourcis</h3>
      <dl className="mt-3 grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-2 text-[13px]">
        {shortcuts.map(([keys, action]) => (
          <div className="contents" key={keys}>
            <dt>
              <kbd className="whitespace-nowrap font-sans">{shortcutText(keys)}</kbd>
            </dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}

export function Help({ close, privacy }: { close: () => void; privacy: boolean }) {
  return (
    <Modal
      title={privacy ? 'Confidentialité de la session' : 'Guide rapide'}
      close={close}
      body={
        privacy
          ? 'Les carnets ouverts restent en mémoire dans cet onglet. Vous décidez quand enregistrer ou envoyer leur contenu.'
          : 'Trame réunit du texte, des données, des paramètres, du code et des graphiques dans une même page.'
      }
    >
      <div className="[&_p]:text-ui [&_p]:leading-relaxed [&_p]:text-subtle [&_h3]:mt-3.5 [&_h3]:mb-1 [&_h3]:font-semibold [&_h3:first-child]:mt-0">
        {privacy ? <PrivacyGuide /> : <QuickGuide />}
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button">Compris</Button>
        </DialogClose>
      </DialogFooter>
    </Modal>
  )
}
