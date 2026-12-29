import { describe, expect, it, vi } from 'vitest'
import { RevisionRegistry, type Cell } from '@trame/domain'
import type { TableSchema } from '@trame/execution-contract'
import { makeCell } from './templates'
import { exportRegistry } from './registry-export'

describe('Exporter la provenance des tables', () => {
  it('conserve le reçu et la révision de la vue sans lire ni décrire les données', () => {
    const registry = new RevisionRegistry()
    const view: Cell = {
      ...makeCell('sql', 'ventes', 'SELECT montant_confidentiel FROM source'),
      engine: 'duckdb',
      view: true,
    }
    const python = makeCell('python', 'bilan', 'ventes.fetchall()', [view.id])
    const schema: TableSchema = {
      format: 'duckdb',
      columns: [{ name: 'montant_confidentiel', type: 'DECIMAL(20,2)' }],
    }
    const entry = registry.record(
      view,
      {
        value: [{ montant_confidentiel: 'valeur privée' }],
        schema,
        ms: 14,
      },
      [],
    )
    const input = { cellId: view.id, revision: entry.revision }
    registry.record(
      python,
      {
        value: 'résultat privé',
        ms: 25,
        transfer: { name: view.name, rows: 53000, bytes: 3050000, schema },
      },
      [input],
    )
    const history = registry.history()
    // Toute future information interne doit être exclue par défaut de cet export.
    Object.assign(history[0].transfer!, { path: '/tmp/fichier.parquet' })
    for (const revision of history)
      Object.defineProperty(revision, 'value', {
        get() {
          throw new Error('Données consultées')
        },
      })
    vi.spyOn(registry, 'history').mockReturnValue(history)

    const exported = exportRegistry(registry)
    expect(exported).not.toMatch(/montant_confidentiel|privé|DECIMAL|SELECT|fetchall|fichier\.parquet/)
    const [report, source] = JSON.parse(exported)
    expect(source.resource).toEqual({
      kind: 'table',
      storage: 'view',
      previewRows: 1,
      schemaFormat: 'duckdb',
      describedColumns: 1,
      schemaTruncated: false,
    })
    expect(report.resource).toEqual({ kind: 'scalar' })
    expect(report.transfer).toEqual({
      ...input,
      rows: 53000,
      bytes: 3050000,
      schemaFormat: 'duckdb',
      describedColumns: 1,
      schemaTruncated: false,
    })
  })

  it('préserve les effectifs d’une table vide et d’une table observée après éviction', () => {
    const registry = new RevisionRegistry(0)
    const cell = makeCell('data', 'ventes', '')
    registry.record(
      cell,
      {
        value: [],
        ms: 1,
        schema: { format: 'arrow', columns: [{ name: 'identifiant', type: 'INT64' }], truncated: true },
      },
      [],
    )
    registry.record(
      cell,
      {
        value: Array.from({ length: 60 }, () => ({ nom_prive: 'secret' })),
        ms: 1,
      },
      [],
    )
    const exported = exportRegistry(registry)
    expect(exported).not.toMatch(/nom_prive|secret|identifiant|INT64/)
    const [observed, empty] = JSON.parse(exported)
    expect(observed.available).toBe(false)
    expect(observed.resource).toEqual({
      kind: 'table',
      storage: 'inline',
      rows: 60,
      observedRows: 50,
      schemaFormat: 'json',
      describedColumns: 1,
      schemaTruncated: false,
    })
    expect(empty.resource).toEqual({
      kind: 'table',
      storage: 'inline',
      rows: 0,
      schemaFormat: 'arrow',
      describedColumns: 1,
      schemaTruncated: true,
    })
    expect(empty.transfer).toBeUndefined()
  })
})
