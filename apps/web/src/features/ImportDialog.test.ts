import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ImportDialog } from './Panels'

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

function render(options: { error?: string; busy?: boolean; replace?: string; parquet?: boolean } = {}) {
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

describe('Importer des données depuis le carnet', () => {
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
    expect(csv).toContain('CSV, TSV, Excel')
    expect(csv).toContain('JSON')
    expect(csv).not.toMatch(/Parquet|Jupyter|Markdown/)
    const parquet = render({ replace: 'ventes', parquet: true })
    expect(parquet).toContain('Parquet (.parquet)')
    expect(parquet).not.toMatch(/CSV|Excel|Jupyter|Coller un tableau/)
  })

  it('annonce la lecture et désactive les deux actions pendant l’import', () => {
    const html = render({ busy: true })
    expect(html).toContain('Lecture du fichier')
    expect(html.match(/<button[^>]*disabled=""/g)).toHaveLength(2)
  })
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
  })
})
