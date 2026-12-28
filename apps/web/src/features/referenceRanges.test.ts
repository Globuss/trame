import { javascript } from '@codemirror/lang-javascript'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { sql, SQLite } from '@codemirror/lang-sql'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { rLanguage } from './rLanguage'
import { referenceRanges, type LinkedSymbol } from './referenceRanges'

const languages = {
  sql: sql({ dialect: SQLite }),
  python: python(),
  javascript: javascript(),
  typescript: javascript({ typescript: true }),
  markdown: markdown(),
  rust: rust(),
  r: rLanguage,
}
const symbols: LinkedSymbol[] = [
  { token: 'ventes', cellId: 'donnees', kind: 'value' },
  { token: 'prix', cellId: 'parametre', kind: 'value' },
  { token: 'rust.main', cellId: 'calcul', kind: 'function' },
  { token: 'tarif', cellId: 'python', kind: 'function' },
]

function matches(type: keyof typeof languages, doc: string, from = 0, to = doc.length) {
  const initial = EditorState.create({ doc, extensions: [languages[type]] })
  // En test il n'y a pas de vue pour terminer une analyse interrompue par CodeMirror.
  expect(ensureSyntaxTree(initial, doc.length, 1000)).not.toBeNull()
  const state = initial.update({}).state
  return referenceRanges(state, type, symbols, from, to).map((range) => ({
    ...range,
    text: state.sliceDoc(range.from, range.to),
  }))
}

describe('Repérage des entrées liées dans le texte visible', () => {
  it.each(['javascript', 'typescript'] as const)(
    'identifie fonctions, alias et paramètres en %s',
    (type) => {
      const code = [
        '// tarif(ventes)',
        'const résultat = rust.main(ventes[0].prix, tarif(prix));',
        'obj.rust.main(obj.prix, "tarif", ventesLocales);',
        'const texte = `prix: ${prix}`;',
        'const ligne = {prix: 1, ventes};',
      ].join('\n')
      const ranges = matches(type, code)
      expect(ranges.map((r) => r.text)).toEqual([
        'rust.main',
        'ventes',
        'tarif',
        'prix',
        'prix',
        'ventes',
      ])
      expect(ranges.map((r) => r.symbol.cellId)).toEqual([
        'calcul',
        'donnees',
        'python',
        'parametre',
        'parametre',
        'donnees',
      ])
    },
  )
  it('ne confond pas les arguments et déclarations TypeScript avec les entrées', () => {
    const code = 'const prix = 3; ventes.map((tarif: number) => tarif * prix); tarif(ventes); ({prix})'
    expect(matches('typescript', code).map((r) => r.text)).toEqual(['ventes', 'tarif', 'ventes'])
  })
  it('cesse de signaler la valeur Python après sa redéfinition', () => {
    const code = 'prix = prix + 1\nprint(prix)'
    expect(matches('python', code)).toMatchObject([{ from: 7, to: 11, text: 'prix' }])
  })
  it('distingue arguments nommés, attributs et expressions Python', () => {
    const code = [
      'def lire(prix): return prix',
      'lire(prix=ventes[0].prix) # ventes',
      'f"prix = {prix}"',
      'print("prix", sous_ventes, ventes[0]["prix"])',
    ].join('\n')
    expect(matches('python', code).map((r) => r.text)).toEqual(['ventes', 'prix', 'ventes'])
  })
  it('reconnaît la lecture Rust et les macros, sans retenir les clés suivantes', () => {
    const code = [
      'let x = inputs["ventes"][0]["prix"];',
      'println!("{}", inputs [ "prix" ]);',
      'obj.inputs["prix"]; items["prix"];',
      'let s=r#"inputs["prix"]"#; // inputs["prix"]',
    ].join('\n')
    expect(matches('rust', code).map((r) => r.text)).toEqual(['inputs["ventes"]', 'inputs [ "prix" ]'])
  })
  it('limite la référence SQL aux sources de table et conserve leur révision', () => {
    const query = `SELECT prix, 'FROM prix' FROM "VENTES" VERSION AS OF 2 v
      JOIN ventes@v1 a ON v.prix = a.prix /* JOIN ventes */ WHERE a.prix > (SELECT value FROM [prix])`
    const ranges = matches('sql', query)
    expect(ranges.map((r) => r.text)).toEqual(['"VENTES" VERSION AS OF 2', 'ventes@v1', '[prix]'])
    expect(ranges.map((r) => r.revision)).toEqual([2, 1, undefined])
  })
  it('distingue la table modifiée des versions utilisées en lecture', () => {
    expect(matches('sql', 'INSERT INTO "ventes" SELECT * FROM ventes@v4').map((r) => r.text)).toEqual([
      '"ventes"',
      'ventes@v4',
    ])
    expect(matches('sql', 'DELETE FROM ventes')).toHaveLength(1)
    expect(matches('sql', 'UPDATE ventes SET prix = 10')).toMatchObject([{ text: 'ventes' }])
  })
  it('emploie la grammaire des notes et ignore le code Markdown', () => {
    const doc = [
      '{{prix}} et {{ ventes[0]["Prix TTC"] }}',
      '`{{prix}}` et {{ventes.length}}',
      '',
      '```',
      '{{ventes}}',
      '```',
      '',
      '[lien](https://test/{{prix}})',
    ].join('\n')
    expect(matches('markdown', doc).map((r) => r.text)).toEqual([
      '{{prix}}',
      '{{ ventes[0]["Prix TTC"] }}',
      '{{ventes.length}}',
    ])
  })
  it('évite les propriétés, les paramètres nommés et les commentaires R', () => {
    const code = 'prix <- 1; f(prix = ventes$prix, q = "prix") + ventes # prix'
    expect(matches('r', code).map((r) => r.text)).toEqual(['ventes', 'ventes'])
  })
  it('conserve les positions absolues et respecte les limites visibles', () => {
    const doc = 'prix + ventes + prix'
    const ranges = matches('python', doc, 7, 16)
    expect(ranges).toEqual([{ from: 7, to: 13, text: 'ventes', symbol: symbols[0] }])
    expect(matches('sql', 'SELECT * FROM\nventes', 14)).toMatchObject([{ from: 14, text: 'ventes' }])
    expect(matches('sql', '/*' + 'x'.repeat(500) + ' FROM ventes */', 500)).toEqual([])
  })
})
