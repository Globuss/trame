import { createElement, type ComponentProps, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ImportDialog } from './ImportDialog'
import { FileDropZone } from './FileDropZone'
import { DropOverlay } from '@/workspace/NotebookDropArea'

// Le contenu du formulaire est indépendant du portail et du focus gérés par Radix.
vi.mock('@/components/ui/dialog', () => {
  const content = ({ children }: { children: ReactNode }) => children
  return {
    ConditionalDialog: content,
    DialogContent: content,
    DialogTitle: content,
    DialogDescription: content,
    DialogFooter: content,
    DialogClose: content,
  }
})

function render(options: Partial<ComponentProps<typeof ImportDialog>> = {}) {
  return renderToStaticMarkup(
    createElement(ImportDialog, {
      busy: false,
      choose: vi.fn(),
      setError: vi.fn(),
      drop: vi.fn(),
      paste: vi.fn(),
      close: vi.fn(),
      ...options,
    }),
  )
}

describe('Indications de dépôt de fichiers', () => {
  it('garde une seule cible de sélection au clavier et nomme les formats attendus', () => {
    const zone = renderToStaticMarkup(
      createElement(FileDropZone, { state: 'idle', choose: vi.fn(), busy: false, formats: 'CSV' }),
    )
    expect(zone.match(/<button\b/g)).toHaveLength(1)
    expect(zone).toMatch(/aria-label="Choisir un fichier" aria-describedby="([^"]+)".*id="\1"[^>]*>CSV</)
    expect(zone).toContain('<svg aria-hidden="true"')
    expect(zone).toContain('role="status"></span>')
  })

  it.each([
    ['ready', 'Relâchez pour importer'],
    ['multiple', 'Déposez un seul fichier à la fois.'],
  ] as const)('annonce la même consigne dans les deux zones en état %s', (state, message) => {
    const layer = renderToStaticMarkup(createElement(DropOverlay, { state, busy: false }))
    const zone = renderToStaticMarkup(
      createElement(FileDropZone, { state, choose: vi.fn(), busy: false }),
    )
    expect(layer).toContain('data-active=')
    expect(zone).toContain('data-' + state + '=')
    for (const html of [zone, layer]) {
      expect(html.slice(html.indexOf('role="status"'))).toContain(message)
    }
  })

  it('masque la consigne au repos et signale une lecture en cours', () => {
    const layer = (busy: boolean) =>
      renderToStaticMarkup(createElement(DropOverlay, { state: 'idle', busy }))
    expect(layer(false)).toContain('aria-hidden="true"')
    expect(layer(false)).not.toContain('Lecture du fichier')
    expect(layer(true)).toContain('Lecture du fichier…')
  })
})

describe('Importer des données depuis le carnet', () => {
  it('cadre l’import selon le parcours et réserve les fichiers liés au contrôle', () => {
    const linkDelimited = vi.fn()
    const chart = render({ next: 'chart', linkDelimited })
    expect(chart).toContain('Créer un graphique')
    expect(chart).toContain('choisissez les axes')
    expect(chart).not.toMatch(/Lier un CSV|Jupyter|Markdown/)
    const quality = render({ next: 'quality', linkDelimited })
    expect(quality).toContain('Contrôler un fichier')
    expect(quality).toContain('choisissez la colonne')
    expect(quality).toContain('Lier un CSV')
    expect(quality).not.toMatch(/Jupyter|Markdown/)
  })

  it('propose le sélecteur et le collage au clavier avant les limites de formats', () => {
    const html = render()
    expect(html).toContain('Choisir un fichier')
    expect(html).toContain('Coller un tableau')
    expect(html).toContain('Jupyter (.ipynb)')
    for (const format of ['SQLite', 'GeoJSON', 'Markdown']) expect(html).toContain(format)
    expect(html).toContain('Formats et limites')
    expect(html.match(/<button[^>]*type="button"/g)).toHaveLength(2)
    expect(html.match(/<summary\b/g)).toHaveLength(1)
    expect(html.match(/lucide-chevron-right/g)).toHaveLength(1)
    expect(html).toContain('Avec Podman')
    expect(html.indexOf('Avec Podman')).toBeLessThan(html.indexOf('<details'))
  })

  it('affiche l’erreur dans le formulaire et garde le sélecteur accessible pour réessayer', () => {
    const error = 'Version de carnet non prise en charge.'
    const html = render({ error })
    expect(html).toContain('role="alert"')
    expect(html).toContain('text-negative')
    expect(html.indexOf(error)).toBeGreaterThan(0)
    expect(html.indexOf(error)).toBeLessThan(html.indexOf('Choisir un fichier'))
    expect(render()).not.toContain('role="alert"')
  })

  it('ne suggère que les formats utilisables par la cellule à remplacer', () => {
    const csv = render({ replace: 'ventes' })
    expect(csv).toContain('CSV, TSV, Parquet, Excel')
    expect(csv).toContain('JSON')
    expect(csv).not.toMatch(/Jupyter|Markdown/)
    const parquet = render({ replace: 'ventes', parquet: true })
    expect(parquet).toContain('Parquet (.parquet)')
    expect(parquet).not.toMatch(/CSV|Excel|Jupyter|Coller un tableau/)
  })

  it('annonce la lecture et désactive les deux actions pendant l’import', () => {
    const html = render({ busy: true })
    expect(html).toContain('Lecture du fichier')
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
  })

  it('explique la liaison automatique et permet aussi de lier un petit fichier', () => {
    const linkDelimited = vi.fn()
    const html = render({ linkDelimited })
    expect(html).toContain('Au-delà de 5 Mio')
    expect(html).toContain('Lier un CSV ou TSV')
    expect(html).toContain('50 lignes maximum')
    expect(html).toContain('exclu des exports')
    const empty = render({ replace: 'ventes', empty: true, linkDelimited })
    expect(empty).toContain('Charger des données dans « ventes »')
    expect(empty).toContain('Lier un CSV ou TSV')
    expect(empty).toContain('Au-delà de 5 Mio')
    expect(empty).not.toContain('Remplacer')
    const environment = {
      id: 'analyse',
      label: 'Analyse',
      version: 'a'.repeat(64),
      languages: ['duckdb' as const],
      memoryMiB: 512,
      cpus: 1,
      maxFileMiB: 1024,
      timeoutMs: 30000,
    }
    expect(render({ linkDelimited, environment })).not.toContain('Lier un CSV ou TSV')
    expect(render({ linkDelimited, environment: { ...environment, csvFiles: true } })).toContain('1 Gio')
    expect(render({ replace: 'ventes', delimited: 'csv', environment })).toContain('ne lit pas les CSV')
  })

  it.each(['csv', 'tsv'] as const)(
    'remplace une liaison %s uniquement par un fichier du même format',
    (delimited) => {
      const html = render({ replace: 'ventes', delimited, linkDelimited: vi.fn() })
      expect(html).toContain(delimited.toUpperCase() + ' (.' + delimited + ')')
      expect(html).toContain('UTF-8')
      expect(html).toContain('première ligne')
      expect(html).not.toMatch(/5 Mio|Parquet|Excel|Coller un tableau|Lier un CSV ou TSV/)
    },
  )
})

describe('Aperçu de la sélection', () => {
  it('garde le tableau défilable au clavier et échappe le texte des cellules', async () => {
    const { SampleTable } = await import('./TableImportDialog')
    const sample = {
      columns: ['<nom>', 'arbre'],
      rows: [['<test>', '{}']],
      count: 1,
      warnings: ['Colonne renommée'],
    }
    const html = renderToStaticMarkup(createElement(SampleTable, { sample }))
    expect(html).toMatch(/tabindex="0"[^>]+role="region"[^>]+overflow-x-auto/i)
    expect(html).toContain('&lt;nom&gt;')
    expect(html).toContain('&lt;test&gt;')
    expect(html).toContain('Colonne renommée')
  })
  it('autorise plusieurs feuilles uniquement pour un ajout et choisit la ligne proposée', async () => {
    const { TableImportDialog } = await import('./TableImportDialog')
    const { LocalReader } = await import('@/imports/reader')
    const props = {
      reader: new LocalReader(),
      commit: vi.fn(),
      close: vi.fn(),
      collection: {
        kind: 'collection' as const,
        sheets: [
          { name: 'Bilan', header: { initial: 3, last: 4 } },
          { name: 'Suivi', header: { initial: 1, last: 3 } },
        ],
        skipped: [],
      },
    }
    const create = (replace: boolean) =>
      renderToStaticMarkup(createElement(TableImportDialog, { ...props, replace }))
    expect(create(false)).toContain('Tout cocher')
    expect(create(false)).toContain('value="3"')
    expect(create(false)).toContain('Importer Bilan')
    expect(create(true)).not.toContain('Tout cocher')
    expect(create(true)).not.toContain('type="checkbox"')
    const guided = renderToStaticMarkup(
      createElement(TableImportDialog, { ...props, replace: false, selectOne: true }),
    )
    expect(guided).toContain('Choisissez la table à analyser.')
    expect(guided).not.toMatch(/type="checkbox"|Remplacer/)
  })
})
