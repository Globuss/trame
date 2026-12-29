import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import type { Cell } from '@trame/domain'
import { Session } from '@/lib/session'
import { shortcutText } from '@/lib/shortcuts'
import { blank, makeCell } from '@/lib/templates'
import { RunWithProfile } from './RunnerControl'
import type { Catalog, RunnerProfile } from './application/execution'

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

const rust = makeCell('rust', 'risque', 'json!(42)')
const profile: RunnerProfile = {
  id: 'analyse',
  label: 'Analyse',
  version: 'a'.repeat(64),
  languages: ['rust', 'duckdb'],
  cpus: 1,
  memoryMiB: 512,
  timeoutMs: 30000,
  maxFileMiB: 1024,
}

function prompt(catalog: Catalog, cells: Cell[] = [rust], refresh = false, active?: RunnerProfile) {
  const client = new QueryClient({
    defaultOptions: { queries: { refetchOnMount: refresh, gcTime: Infinity } },
  })
  client.setQueryData(['runners', 'catalog'], catalog)
  const session = new Session(blank('Test', cells), false, { run: vi.fn(), dispose: vi.fn() })
  if (active) session.setEnvironment({ profile: active, run: vi.fn(), dispose: vi.fn() })
  const run = vi.fn()
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(RunWithProfile, { session, cells, close: vi.fn(), run }),
    ),
  )
  expect(session.snapshot().environment).toBe(active)
  expect(run).not.toHaveBeenCalled()
  return html
}

describe('Autorisation au premier calcul', () => {
  it('distingue le moteur Rust des appels depuis TypeScript et permet de relire le catalogue', () => {
    const caller = makeCell('typescript', 'controle', 'risque.moyenne([])', [rust.id])
    caller.bindings = [{ cellId: rust.id, name: 'moyenne', alias: 'risque.moyenne' }]
    const cells = [rust, caller]
    const old: RunnerProfile = { ...profile, languages: ['rust', 'typescript'] }
    const catalog = { enabled: true, available: true, profiles: [old] }
    const message = prompt(catalog, cells, false, old)
    expect(message).toContain('Changer de profil pour appeler Rust')
    expect(message).toContain('Ce serveur exécute Rust')
    expect(message).toContain('Réessayer')
    expect(message).not.toMatch(/Autoriser et exécuter|Reconstruisez|risque\.moyenne/)
    const updated: RunnerProfile = { ...old, version: 'b'.repeat(64), rustFunctions: true }
    const other = { ...updated, id: 'jupyter', label: 'Jupyter', version: 'c'.repeat(64) }
    const html = prompt({ ...catalog, profiles: [other, updated] }, cells, false, old)
    expect(html).toMatch(/checked=""[^<]*<span>Podman \(Analyse\)/)
    expect(html).toContain('réinitialise les résultats')
    expect(html).toContain('Autoriser et exécuter')
    expect(html).not.toContain('Réessayer')
  })

  it('oriente vers un profil capable d’appeler Python quand le carnet requiert aussi Rust', () => {
    const source = makeCell('python', 'tarifs', 'def total(): return 42')
    const caller = makeCell('typescript', 'commande', 'total()', [source.id])
    caller.bindings = [{ cellId: source.id, name: 'total', alias: 'total' }]
    const cells = [rust, source, caller]
    const old: RunnerProfile = { ...profile, languages: ['rust', 'python', 'typescript'] }
    const current: RunnerProfile = {
      ...old,
      pythonFunctions: true,
      label: 'Mixte',
      version: 'b'.repeat(64),
    }
    const catalog = { available: true, enabled: true, profiles: [old] }
    expect(prompt(catalog, cells)).toContain('Reconstruisez les images Podman')
    const html = prompt({ ...catalog, profiles: [old, current] }, cells)
    expect(html).toContain('Profil Mixte')
    expect(html).toContain('code complet de sa cellule')
    expect(html).not.toContain('def total')
    expect(html).toContain('Autoriser et exécuter')
    expect(html).not.toContain('navigateur')
  })

  it('explique au premier calcul R les suggestions sur demande et la réutilisation des fichiers', () => {
    const kernel = { interactive: true, inspection: true, completion: true }
    const interactive: RunnerProfile = {
      ...profile,
      languages: ['python', 'r', 'duckdb'],
      capabilities: { python: { ...kernel, parquet: true }, r: kernel },
      reuseParquet: true,
    }
    const html = prompt({ available: true, enabled: true, profiles: [interactive] }, [
      makeCell('r', 'moyenne', 'mean(c(1,2))'),
    ])
    expect(html).toContain('Exécuter R sur le serveur local')
    expect(html).toContain('fichier Parquet complet')
    expect(html).toContain('Python Jupyter en mode reproductible')
    expect(html).toContain('10 minutes d’inactivité')
    expect(html).toContain(shortcutText('completion'))
    expect(html).not.toContain('mean(')
  })

  it('explique la projection sans divulguer le SELECT ni proposer les anciens profils', () => {
    const sales = {
      ...makeCell('sql', 'ventes', 'SELECT montant_prive FROM source_csv'),
      engine: 'duckdb' as const,
      view: true as const,
    }
    const reader = makeCell('python', 'n', 'ventes.count("*").fetchone()[0]', [sales.id])
    const old: RunnerProfile = {
      ...profile,
      languages: ['duckdb', 'python'],
      capabilities: {
        python: { parquet: true, interactive: false, completion: false, inspection: false },
      },
    }
    const catalog = { available: true, enabled: true, profiles: [old] }
    expect(prompt(catalog, [sales, reader])).toContain('reconstruisez les images')
    const active = { ...old, materializeViews: true as const }
    const html = prompt({ ...catalog, profiles: [old, active] }, [sales, reader])
    expect(html).toContain('Lire la vue complète dans Python')
    expect(html).toContain('sans accès aux fichiers sources')
    expect(html).not.toMatch(/type="radio"|montant_prive|source_csv/)
  })

  it('propose le seul profil compatible sans lancer le calcul ni exposer le code', () => {
    const html = prompt({ available: true, enabled: true, profiles: [profile] })
    expect(html).toContain('Exécuter Rust sur le serveur local')
    expect(html).toContain('Profil Analyse')
    expect(html).toContain('Autoriser et exécuter')
    expect(html).toContain('Annuler')
    expect(html).not.toMatch(/type="radio"|json!|Parquet/)
  })
  it('sélectionne le premier profil adapté à toutes les dépendances, y compris les fichiers', () => {
    const parquet = { ...makeCell('data', 'ventes', ''), parquet: true as const }
    const profiles = [
      { ...profile, version: 'b'.repeat(64), label: 'Sans fichier', maxFileMiB: 0 },
      {
        ...profile,
        version: 'c'.repeat(64),
        label: 'Sans DuckDB',
        languages: ['rust'] as RunnerProfile['languages'],
      },
      profile,
      { ...profile, version: 'd'.repeat(64), label: 'Simulation' },
    ]
    const html = prompt({ available: true, enabled: true, profiles }, [parquet, rust])
    expect(html).toContain('fichier Parquet complet')
    expect(html).toContain('1 Gio')
    expect(html.match(/type="radio"/g)).toHaveLength(2)
    expect(html).toMatch(/checked=""[^<]*<span>Podman \(Analyse\)/)
    expect(html).toContain('Simulation')
    expect(html).not.toContain('Sans ')
  })
  it('ne propose pas d’autoriser un profil en cache pendant sa vérification', () => {
    const html = prompt({ available: true, enabled: true, profiles: [profile] }, [rust], true)
    expect(html).toContain('Vérification du serveur')
    expect(html).not.toMatch(/Analyse|Autoriser et exécuter/)
  })
  it('permet de revérifier un serveur indisponible sans proposer de calcul', () => {
    const html = prompt({ available: false, enabled: true, profiles: [profile] })
    expect(html).toContain('Réessayer')
    expect(html).not.toMatch(/Analyse|Autoriser et exécuter/)
  })
  it('refuse un plan incompatible avec les profils disponibles', () => {
    const html = prompt({ available: true, enabled: true, profiles: [profile] }, [
      rust,
      makeCell('python', 'ventes', '[1]'),
    ])
    expect(html).toContain('Aucun profil')
    expect(html).not.toContain('Autoriser et exécuter')
  })
})
