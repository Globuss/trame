import { useState } from 'react'
import { CircleAlert, ClipboardPaste, Link2 } from 'lucide-react'
import { linkedLabel } from '@trame/domain'
import {
  ConditionalDialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Summary } from '@/components/ui/disclosure'
import * as ui from '@/components/ui/notebook'
import { cn } from '@/lib/utils'
import type { RunnerProfile } from '@/runners/application/execution'
import { linkedFileNotice } from '@/runners/profileNotices'
import { FileDropZone } from './FileDropZone'
import { useFileDrop } from './useFileDrop'

const guidedImports = {
  chart: {
    title: 'Créer un graphique',
    description: 'Importez une table de 1 000 lignes maximum puis choisissez les axes du graphique.',
  },
  quality: {
    title: 'Contrôler un fichier',
    description: 'Importez une table puis choisissez la colonne et la règle à vérifier.',
  },
}

export function ImportDialog({
  close,
  choose,
  error,
  setError,
  drop,
  paste,
  busy,
  parquet,
  delimited,
  linkDelimited,
  environment,
  replace,
  empty,
  next,
}: {
  close: () => void
  choose: () => void
  error?: string
  setError: (message: string) => void
  drop: (file: File) => void
  paste: (csv: string) => void
  busy: boolean
  parquet?: boolean
  delimited?: 'csv' | 'tsv'
  linkDelimited?: () => void
  environment?: RunnerProfile
  replace?: string
  empty?: boolean
  next?: keyof typeof guidedImports
}) {
  const [csv, setCsv] = useState('')
  const [manual, setManual] = useState(false)
  const format = parquet ? 'parquet' : delimited
  const label = linkedLabel({ parquet: parquet || undefined, delimited })
  const canLinkDelimited =
    !environment ||
    (environment.csvFiles && environment.maxFileMiB > 0 && environment.languages.includes('duckdb'))

  const { state, handlers } = useFileDrop({ disabled: busy || manual, onFile: drop, onError: setError })
  const chart = next === 'chart'
  const formats = format
    ? label + ' (.' + format + ')'
    : chart
      ? 'CSV, TSV, Excel, JSON, GeoJSON ou SQLite jusqu’à 5 Mio'
      : replace || next
        ? 'CSV, TSV, Parquet, Excel, JSON, GeoJSON ou SQLite'
        : undefined
  const canLink = !chart && linkDelimited && canLinkDelimited
  const guide = next && guidedImports[next]
  return (
    <ConditionalDialog onClose={close}>
      <DialogContent {...handlers} className={cn(ui.modal, 'rounded-xl max-sm:p-4')}>
        <DialogTitle>
          {replace
            ? (empty ? 'Charger des données dans « ' : 'Remplacer « ') + replace + ' »'
            : manual
              ? 'Coller un tableau'
              : (guide?.title ?? 'Importer un fichier')}
        </DialogTitle>
        <DialogDescription className={(replace && !empty) || next ? undefined : 'sr-only'}>
          {replace && !empty
            ? 'Gardez les noms de colonnes utilisés par les calculs liés.'
            : manual
              ? 'Collez les lignes à importer.'
              : (guide?.description ?? 'Déposez un fichier ou choisissez-le sur votre appareil.')}
        </DialogDescription>
        {error && (
          <p
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-negative/20 bg-loss-bg px-3 py-2.5 text-ui font-medium text-negative wrap-anywhere motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
          >
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        )}

        {manual ? (
          <>
            <label className={ui.formField}>
              Tableau avec titres ou données JSON
              <textarea
                className="mt-2 block w-full rounded-md border p-3 font-mono text-xs font-normal"
                name="lignes"
                autoFocus={typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches}
                autoComplete="off"
                spellCheck={false}
                rows={7}
                placeholder={'mois;montant\nJanvier;120\nFévrier;140'}
                value={csv}
                onChange={(event) => {
                  if (error) setError('')
                  setCsv(event.target.value)
                }}
              />
              <span className={cn(ui.muted, 'mt-2 block')}>
                Copiez les lignes d’un tableur, du texte CSV ou une liste d’objets JSON.
              </span>
            </label>
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setManual(false)}>
                Retour
              </Button>
              <Button disabled={busy || !csv.trim()} onClick={() => paste(csv)}>
                Importer les lignes
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <FileDropZone state={state} busy={busy} choose={choose} formats={formats} />
            {!format && (
              <div className="-mt-1 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
                <Button
                  type="button"
                  className="flex-1 gap-2 text-cell pointer-coarse:min-h-10"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setError('')
                    setManual(true)
                  }}
                >
                  <ClipboardPaste aria-hidden="true" />
                  Coller un tableau
                </Button>
                {canLink && (
                  <Button
                    type="button"
                    className="flex-1 gap-2 text-cell pointer-coarse:min-h-10"
                    variant="outline"
                    disabled={busy}
                    onClick={linkDelimited}
                  >
                    <Link2 aria-hidden="true" />
                    Lier un CSV ou TSV
                  </Button>
                )}
              </div>
            )}
            {!chart && (
              <p className="text-cell text-pretty leading-relaxed text-subtle">
                {!format &&
                  (canLinkDelimited
                    ? 'Au-delà de 5 Mio, les CSV et TSV sont liés automatiquement. '
                    : 'Pour lier un CSV ou TSV, choisissez un environnement compatible. ')}
                {environment
                  ? linkedFileNotice(environment, format)
                  : 'Dans cet onglet, la lecture est locale. Avec Podman, le serveur reçoit le fichier dès l’aperçu.'}
              </p>
            )}
            <details className="border-t pt-2 text-ui text-subtle [&_h3]:mt-3 [&_h3]:font-medium [&_h3]:text-heading [&_p]:mt-1 [&_p]:leading-relaxed">
              <Summary className="text-heading">Formats et limites</Summary>
              {!format && (
                <>
                  <h3>Tables du carnet</h3>
                  <p>
                    CSV, TSV, Excel (.xlsx), JSON, JSON Lines (.jsonl ou .ndjson) et GeoJSON jusqu’à 5
                    Mio. Chaque table convertie est limitée à 2 Mio et exportée avec le carnet. Pour
                    Excel, vérifiez la ligne des titres.
                  </p>
                  <h3>GeoJSON et SQLite</h3>
                  <p>
                    GeoJSON donne une ligne par entité, avec les coordonnées des points. Pour SQLite
                    (.db, .sqlite ou .sqlite3, 5 Mio maximum), seules les tables choisies sont copiées.
                  </p>
                </>
              )}
              {chart ? (
                <>
                  <h3>Parquet et gros fichiers CSV ou TSV</h3>
                  <p>
                    Choisissez « Importer un fichier » puis regroupez les données avant de créer un
                    graphique.
                  </p>
                </>
              ) : (
                <>
                  <h3>{label ? 'Fichier ' + label + ' lié' : 'Fichiers liés'}</h3>
                  <p>
                    {format
                      ? 'Pour remplacer cette source, choisissez un autre fichier ' + label + '. '
                      : 'Les fichiers Parquet sont toujours liés. Vous pouvez aussi lier un CSV ou TSV de 5 Mio ou moins. '}
                    {!parquet &&
                      'Pour les fichiers texte, utilisez UTF-8 avec les noms de colonnes en première ligne. '}
                    DuckDB affiche un aperçu de 50 lignes maximum et interroge le fichier complet. Le
                    fichier est exclu des exports. Reliez-le à chaque réouverture.
                  </p>
                </>
              )}
              {!replace && !next && (
                <>
                  <h3>Markdown</h3>
                  <p>
                    Un fichier .md ou .markdown en UTF-8 jusqu’à 2 Mio devient une note modifiable. Les
                    images externes restent masquées.
                  </p>
                  <h3>Images</h3>
                  <p>
                    PNG, JPEG ou WebP jusqu’à 2 Mio et 16 mégapixels. Les images et leurs métadonnées
                    sont intégrées aux notes.
                  </p>
                  <h3>Carnets</h3>
                  <p>
                    Les carnets s’ouvrent séparément sans exécuter de code. Trame (.json) jusqu’à 8 Mio
                    ou Jupyter (.ipynb) au format 4 jusqu’à 16 Mio. La conversion conserve les images
                    compatibles des notes et écarte les sorties. Le carnet obtenu doit tenir dans 8 Mio.
                    Vérifiez les bibliothèques et les liens entre cellules.
                  </p>
                </>
              )}
            </details>
          </>
        )}
      </DialogContent>
    </ConditionalDialog>
  )
}
