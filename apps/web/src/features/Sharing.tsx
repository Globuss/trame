import { useState } from 'react'
import {
  AppWindow,
  ArrowDownToLine,
  ChevronRight,
  FileJson2,
  FileText,
  Layers3,
  NotebookText,
  Printer,
} from 'lucide-react'
import { toast } from 'sonner'
import {
  linkedLabel,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  sqlMutationTarget,
  type Notebook,
} from '@trame/domain'
import { Button } from '@/components/ui/button'
import { fileFormat } from '@/components/ui/notebook'
import { exportJupyter } from '@/lib/jupyter'
import { asError } from '@/lib/session'
import { versionedSources } from '@/lib/sqlHistory'
import { download } from './Common'
import { Modal } from './Panels'
import { exportMarkdown } from '@/lib/exportMarkdown'

const formats = {
  json: {
    title: 'Carnet Trame',
    description: 'Conserver le code et les données intégrées d’origine.',
    icon: FileJson2,
    serialize: serializeNotebook,
    suffix: '.trame.json',
    mime: 'application/json',
  },
  template: {
    title: 'Modèle Trame',
    description: 'Réutiliser la méthode avec des cellules de données vides.',
    icon: Layers3,
    serialize: serializeTemplate,
    suffix: '-modele.trame.json',
    mime: 'application/json',
  },
  ipynb: {
    title: 'Jupyter',
    description: 'Carnet .ipynb avec un noyau principal.',
    icon: NotebookText,
    serialize: exportJupyter,
    suffix: '.ipynb',
    mime: 'application/x-ipynb+json',
  },
  markdown: {
    title: 'Document Markdown',
    description: 'Texte, blocs de code et données intégrées.',
    icon: FileText,
    serialize: exportMarkdown,
    suffix: '.md',
    mime: 'text/markdown',
  },
}

export function SqlSharingNotice({
  doc,
  application = false,
  includeData,
}: {
  doc: Notebook
  application?: boolean
  includeData: boolean
}) {
  const writes = doc.cells.some(
    (c) => c.type === 'sql' && c.engine === 'duckdb' && sqlMutationTarget(c.source),
  )
  const tables = new Set(doc.cells.filter((c) => c.lakeId).map((c) => c.name))
  const pinned = doc.cells.some((c) =>
    versionedSources(c).some((ref) => ref.revision && !tables.has(ref.name)),
  )
  const versioned = doc.cells.some((c) => c.lakeId)
  if (!writes && !pinned && !versioned) return null
  return (
    <div className="space-y-1 rounded-lg bg-paper px-3 py-2 text-xs leading-relaxed text-subtle">
      {writes && (
        <p>
          {includeData && (
            <strong className="font-medium text-heading">
              {application ? 'L’application' : 'Le carnet Trame'} inclut les données intégrées d’origine,
              même les lignes supprimées en SQL.{' '}
            </strong>
          )}
          L’historique reste dans cet onglet. Relancez les requêtes SQL pour retrouver les modifications.
        </p>
      )}
      {versioned && (
        <p>
          Les tables versionnées restent sur le serveur local. Le fichier exporté ne contient ni ces
          données ni leurs clés d’accès. Utilisez les versions locales du carnet pour retrouver ces
          tables.
        </p>
      )}
      {pinned && (
        <p>
          Pour les versions de session, recalculez les sources en mode Édition à la réouverture. Dans «
          Versions des sources », vérifiez les données puis choisissez « Relier à cette session ».
        </p>
      )}
    </div>
  )
}

export function Sharing({
  doc,
  close,
  markExported,
  preview,
  report,
  running,
}: {
  doc: Notebook
  close: () => void
  markExported: () => void
  preview: () => void
  report: () => void
  running: boolean
}) {
  const [application, configure] = useState(false)
  const [includeData, include] = useState(false)
  const tables = doc.cells.filter((c) => c.type === 'data')
  const embedded = tables.filter((c) => !!c.source.trim())
  const required = tables.filter((c) => !c.disabled && (!includeData || !c.source.trim())).length
  const parameters = doc.cells.filter((c) => c.type === 'parameter' && !c.disabled)
  const notice = (
    <>
      {doc.cells.some((c) => c.disabled) && (
        <p className="text-xs leading-relaxed text-subtle">
          Les cellules désactivées restent dans les fichiers de travail et les applications. Le rapport
          PDF les exclut.
        </p>
      )}
      {doc.cells.some((c) => c.images) && (
        <p className="text-xs leading-relaxed text-subtle">
          Les images des notes sont incluses, y compris leurs éventuelles métadonnées de localisation.
        </p>
      )}
    </>
  )
  const save = (format: keyof typeof formats | 'app') => {
    try {
      const title = doc.title.trim() || 'Sans titre'
      if (format === 'app')
        download(serializeApplication(doc, includeData), title + '.app.trame.json', 'application/json')
      else {
        const { serialize, suffix, mime } = formats[format]
        download(serialize(doc), title + suffix, mime)
        if (format === 'json') markExported()
      }
      toast.success('Téléchargement demandé. Vérifiez le fichier avant de quitter.')
      close()
    } catch (e) {
      toast.error(asError(e))
    }
  }
  if (application)
    return (
      <Modal
        title="Partager une application"
        close={close}
        body="Votre collègue importe le fichier dans Trame, renseigne les champs et lance le calcul. Le code reste consultable en mode Édition."
      >
        <div className="space-y-3 text-ui">
          <div className="rounded-lg bg-paper p-3">
            <b className="font-semibold">{doc.title || 'Sans titre'}</b>
            <p className="mt-1 text-muted-foreground">
              {parameters.length
                ? parameters.length + (parameters.length === 1 ? ' champ' : ' champs') + ' à remplir. '
                : ''}
              {required === 0
                ? 'Aucun fichier à fournir'
                : required === 1
                  ? '1 fichier à fournir'
                  : required + ' fichiers à fournir'}
            </p>
            {!!tables.length && (
              <ul className="mt-2 border-t pt-2">
                {tables.map((c) => (
                  <li className="flex items-center justify-between gap-2 py-1" key={c.id}>
                    <code className="truncate">{c.name}</code>
                    <span className="shrink-0 text-muted-foreground">
                      {c.disabled
                        ? 'Désactivé'
                        : c.lakeId
                          ? 'Table locale non incluse'
                          : linkedLabel(c)
                            ? linkedLabel(c) + ' à relier'
                            : includeData && c.source.trim()
                              ? 'Inclus'
                              : 'Tableau à fournir'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!!embedded.length && (
            <label className="flex cursor-pointer items-start gap-2">
              <input
                className="mt-0.5 size-4 shrink-0"
                type="checkbox"
                checked={includeData}
                onChange={(e) => include(e.target.checked)}
              />
              Inclure les données intégrées dans le fichier
            </label>
          )}
          <SqlSharingNotice doc={doc} application includeData={includeData} />
          <p className="leading-relaxed text-muted-foreground">
            Les notes, le code et les valeurs des paramètres sont toujours inclus. Relisez-les avant de
            partager. Les résultats, le journal et les fichiers liés restent ici.
          </p>
        </div>
        {notice}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" className="mr-auto" onClick={() => configure(false)}>
            Retour
          </Button>
          <Button variant="outline" onClick={preview}>
            Voir la vue Application
          </Button>
          <Button onClick={() => save('app')}>
            <ArrowDownToLine /> Télécharger
          </Button>
        </div>
      </Modal>
    )
  return (
    <Modal
      title="Partager et exporter"
      close={close}
      body="Choisissez ce que la personne pourra faire avec votre travail. Aucun fichier n’est envoyé automatiquement."
    >
      {notice}
      <div className="grid gap-2">
        <button className={fileFormat} onClick={() => configure(true)}>
          <AppWindow />
          <span>
            <b>Application Trame</b>
            <small>Remplir les champs et actualiser les résultats sans éditer le code.</small>
          </span>
          <ChevronRight />
        </button>
        <button className={fileFormat + ' disabled:opacity-50'} onClick={report} disabled={running}>
          <Printer />
          <span>
            <b>Rapport PDF</b>
            <small>
              {running
                ? 'Attendez la fin du calcul.'
                : 'Choisir les notes et les résultats à imprimer, sans les sources.'}
            </small>
          </span>
          <ChevronRight />
        </button>
      </div>
      <div className="grid gap-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          Fichiers de travail sans les résultats ni le journal
        </h3>
        <SqlSharingNotice doc={doc} includeData={!!embedded.length} />
        {(Object.keys(formats) as (keyof typeof formats)[]).map((key) => {
          const { title, description, icon: Icon } = formats[key]
          return (
            <button key={key} className={fileFormat} onClick={() => save(key)}>
              <Icon />
              <span>
                <b>{title}</b>
                <small>{description}</small>
              </span>
              <ArrowDownToLine />
            </button>
          )
        })}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Vérifiez les notes, le code et les paramètres avant tout partage. Un modèle les conserve
        également.
      </p>
    </Modal>
  )
}
