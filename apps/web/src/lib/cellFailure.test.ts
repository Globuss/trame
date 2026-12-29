import { describe, expect, it } from 'vitest'
import { RunnerRequestError } from '@/runners/application/execution'
import { makeCell } from './templates'
import { diagnose } from './cellFailure'

describe('Messages de calcul', () => {
  it('explique la limite de calcul sans publier le détail de la requête', () => {
    const cell = makeCell('quality', 'controle', '')
    const info = diagnose(cell, new Error('Limite de calcul ou de taille atteinte. Valeur privée'))
    expect(info.title).toMatch(/DuckLake/)
    expect(JSON.stringify(info)).not.toContain('privée')
  })
  it('identifie une erreur Python dans un appel mixte sans publier les arguments', () => {
    const cell = makeCell('typescript', 'commande', 'total(finance.prix())')
    cell.bindings = [
      { cellId: 'montants', name: 'prix', alias: 'finance.prix' },
      { cellId: 'tarifs', name: 'total', alias: 'total' },
    ]
    const info = diagnose(cell, new Error('Erreur dans la fonction Python « total ». Valeur privée'))
    expect(info.title).toBe('Appel Python impossible')
    expect(JSON.stringify(info)).not.toContain('privée')
    const missing = new Error('La fonction Python « total » n’est plus disponible dans « tarifs ».')
    expect(diagnose(cell, missing).title).toBe('Fonction Python indisponible')
  })

  it.each([
    [
      'rust',
      'Compilation Rust impossible. ligne 4, colonne 2 error[E0308]: mismatched types',
      'E0308',
      'Ligne 4, colonne 2',
    ],
    ['rust', 'Échec du calcul Rust. panicked', 'Exécution Rust', 'entrées'],
    ['python', 'Traceback\nNameError:', 'Nom inconnu', 'entrées'],
    ['sql', 'no such table:', 'Table SQL introuvable', '@'],
    ['sql', 'no such column:', 'Colonne SQL introuvable', 'tableau'],
    ['sql', 'ValueError : Première ligne trop volumineuse', '2 Mio', 'colonnes'],
    ['sql', 'Binder Error: Can only update base table', 'lecture seule', 'DuckDB'],
    ['sql', 'Les versions historiques sont en lecture seule.', 'lecture seule', 'numéro'],
    ['sql', 'Sélectionnez DuckDB dans cette cellule SQL', 'DuckDB requis', 'réglages'],
    [
      'sql',
      'Cet historique a été effacé ou appartient à une autre session.',
      'Résultats SQL à relier',
      'Relier à cette session',
    ],
    ['typescript', 'Durée maximale dépassée (30 s).', 'Délai', 'volume'],
    ['javascript', 'erreur inconnue', 'JavaScript', 'Édition'],
  ] as const)('explique %s sans publier de données du moteur (%s)', (type, detail, title, hint) => {
    const info = diagnose(makeCell(type, 'calcul', ''), new Error(detail + ' contenu privé'))
    expect(info.title).toContain(title)
    expect(info.hint).toContain(hint)
    expect(JSON.stringify(info)).not.toContain('privé')
  })
  it('distingue un refus HTTP d’une erreur dans le code', () => {
    const cell = makeCell('sql', 'exemple', 'SELECT 1')
    const info = diagnose(cell, new RunnerRequestError(403, 'corps privé'))
    expect(info.title).toContain('HTTP 403')
    expect(info.hint).toContain('serveur local')
    expect(JSON.stringify(info)).not.toContain('privé')
    expect(diagnose(cell, new RunnerRequestError(0, 'offline')).title).toContain('inaccessible')
  })
})
