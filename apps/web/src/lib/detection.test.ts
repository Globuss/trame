import { CompletionContext, insertCompletionText } from '@codemirror/autocomplete'
import { sql, SQLite } from '@codemirror/lang-sql'
import { javascript } from '@codemirror/lang-javascript'
import { rust } from '@codemirror/lang-rust'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { RevisionRegistry, type Cell, type CellType, type Notebook } from '@trame/domain'
import { editorCompletions } from '../features/Editor'
import { detectContent, matchingCommands, referenceCandidates, sqlIdentifier } from './detection'
import type { Output } from './session'
import { SqlHistory } from './sqlHistory'

describe('Reconnaître le contenu d’une nouvelle note', () => {
  it.each([
    ['SELECT mois, ca FROM ventes', 'sql'],
    ['UPDATE ventes SET prix = 3', 'sql'],
    ['INSERT INTO ventes VALUES (42)', 'sql'],
    ['DELETE FROM ventes WHERE prix < 0', 'sql'],
    ['-- synthèse\nwith total as (select 42) select * from total', 'sql'],
    ['def total(lignes):\n    return len(lignes)', 'python'],
    ['from math import sqrt', 'python'],
    ['[ligne for ligne in ventes]', 'python'],
    ['total = sum(ventes)', 'python'],
    ['a = 42\nprint(a)', 'python'],
    ['print("test")', 'python'],
    ['const prix: number = 5', 'typescript'],
    ['interface Vente { mois: string }', 'typescript'],
    ['function total(val: number) { return val }', 'typescript'],
    ['let total: u64 = (1..=1_000).sum();\ntotal', 'rust'],
    ['json!({ "prix": 42 })', 'rust'],
    ['let mut n = 0;', 'rust'],
    ['ventes <- c(1, 2, 3)', 'r'],
    ['data.frame(prix = c(1, 2, 3))', 'r'],
  ])('propose le langage du texte « %s » en préservant la source', (source, language) => {
    expect(detectContent(source)).toEqual({ kind: 'code', languages: [language], source })
  })

  it.each(['console.log(42)', 'const prix = 5', 'ventes.map(v => v.ca)', '// exemple\nconst x = 1'])(
    'laisse le choix entre JS et TS pour %s',
    (source) => {
      expect(detectContent(source)).toEqual({
        kind: 'code',
        languages: ['javascript', 'typescript'],
        source,
      })
    },
  )

  it('respecte le langage indiqué dans un bloc Markdown isolé et conserve son indentation', () => {
    expect(detectContent('```rust\n42\n```')).toEqual({
      kind: 'code',
      languages: ['rust'],
      source: '42',
    })
    expect(detectContent('```py\r\nif ok:\r\n  print(42)\r\n```')).toEqual({
      kind: 'code',
      languages: ['python'],
      source: 'if ok:\r\n  print(42)',
    })
  })

  it.each([
    '[{"nom":"Chaise","prix":42}]',
    'mois\tca\nmai\t20',
    'produit;prix\r\n"café;sucre";2,50',
    'nom,qté\nA,2\nB,4',
  ])('reconnaît le collage tabulaire %# en conservant la ponctuation', (source) => {
    expect(detectContent(source)).toEqual({ kind: 'table', source })
  })

  it.each([
    '',
    'Quelques idées',
    '# Ventes\nÉvolution du mois',
    '/sql',
    'a;b\n1',
    'Note\n```js\n42\n```',
  ])('ne propose rien pour un texte ordinaire ou incomplet, cas %#', (source) => {
    expect(detectContent(source)).toBeNull()
  })
})

function fixture(type: CellType, source: string) {
  const cell: Cell = { id: 'editor', type, source, name: 'total', dependsOn: [] }
  const doc: Notebook = {
    schemaVersion: 1,
    title: 'Ventes',
    updatedAt: '2026-03-01T12:00:00Z',
    id: 'carnet',
    cells: [
      cell,
      { id: 'prices', name: 'ventes', type: 'data', source: '', dependsOn: [] },
      { id: 'vat', name: 'taux', type: 'parameter', source: '0.2', dependsOn: [] },
      { id: 'notes', name: 'notes', type: 'markdown', source: '', dependsOn: [] },
      { id: 'summary', name: 'rapport', type: 'python', source: '', dependsOn: ['editor'] },
      { id: 'report', name: 'courbe', type: 'chart', source: '', dependsOn: ['summary'] },
    ],
  }
  const props = {
    cell,
    doc,
    sqlVersions: { registry: new RevisionRegistry(), sqlHistory: new SqlHistory({ ...doc, cells: [] }) },
    outputs: {} as Record<string, Output>,
    autoDetect: true,
    onChange: vi.fn(),
    onRun: vi.fn(),
    onNext: vi.fn(),
    onConvert: vi.fn(),
    onCommand: vi.fn(),
    onReference: vi.fn(),
  }
  return props
}

// CodeMirror calcule les complétions sur un état texte, sans rendu ni exécution.
async function complete(
  type: CellType,
  source: string,
  cursor = source.length,
  arrange?: (props: ReturnType<typeof fixture>) => void,
) {
  const props = fixture(type, source)
  arrange?.(props)
  const extensions =
    type === 'sql'
      ? [sql({ dialect: SQLite })]
      : ['javascript', 'typescript'].includes(type)
        ? [javascript({ typescript: type === 'typescript' })]
        : type === 'rust'
          ? [rust()]
          : []
  let state = EditorState.create({ doc: source, selection: { anchor: cursor }, extensions })
  const ctx = new CompletionContext(state, cursor, false)
  const results = await Promise.all(editorCompletions(() => props).map((query) => query(ctx)))
  const options = results.flatMap((result) => result?.options ?? [])
  const labels = options.map((option) => option.label)
  const choose = (label: string, detail?: string) => {
    const option = options.find((item) => item.label === label && (!detail || item.detail === detail))
    const result = option && results.find((item) => item?.options.includes(option))
    if (!result || !option || !option.apply) throw new Error('Choix absent')
    const view = {
      state,
      dispatch(spec: TransactionSpec) {
        state = state.update(spec).state
      },
    }
    if (typeof option.apply === 'string') {
      view.dispatch(insertCompletionText(state, option.apply, result.from, result.to ?? cursor))
    } else option.apply(view as EditorView, option, result.from, result.to ?? cursor)
    return state.doc.toString()
  }
  return { ...props, labels, options, choose, cursor: () => state.selection.main.head }
}

describe('Choisir une commande dans l’éditeur', () => {
  it('affiche la palette dans une cellule de code vide et attend une validation', async () => {
    const editor = await complete('python', '/')
    expect(editor.labels).toEqual([
      '/sql',
      '/python',
      '/js',
      '/ts',
      '/rust',
      '/r',
      '/qualite',
      '/chart',
      '/data',
      '/param',
      '/md',
      '/ai',
      '/import',
    ])
    expect(editor.onConvert).not.toHaveBeenCalled()
    expect(editor.onCommand).not.toHaveBeenCalled()
    editor.choose('/sql')
    expect(editor.onConvert).toHaveBeenCalledWith('sql', '')
    expect(editor.onRun).not.toHaveBeenCalled()
  })

  it('conserve le texte de la note et ne détourne pas les divisions', async () => {
    const editor = await complete('markdown', '/pyprint(42)', 3)
    editor.choose('/python')
    expect(editor.onConvert).toHaveBeenCalledWith('python', 'print(42)')
    const rust = await complete('markdown', '/rujson!(42)', 3)
    rust.choose('/rust')
    expect(rust.onConvert).toHaveBeenCalledWith('rust', 'json!(42)')
    expect(rust.onRun).not.toHaveBeenCalled()
    expect(matchingCommands('4/', 'python', false)).toEqual([])
    expect(matchingCommands('/sql', 'python', true)).toEqual([])
  })

  it('convertit une note en R et lie une variable sans proposer de méthodes JavaScript', async () => {
    const command = await complete('markdown', '/r')
    expect(command.labels).toEqual(['/r', '/rust'])
    command.choose('/r')
    expect(command.onConvert).toHaveBeenCalledWith('r', '')
    const code = await complete('r', 'mean(@ven')
    expect(code.choose('@ventes')).toBe('mean(ventes')
    expect(code.onReference).toHaveBeenCalledWith('prices')
    expect((await complete('r', 'data.')).labels).not.toContain('map')
  })

  it.each([
    ['/ai', 'ai'],
    ['/import', 'upload'],
  ])('retire %s avant d’ouvrir son panneau', async (label, action) => {
    const editor = await complete('markdown', label)
    expect(editor.choose(label)).toBe('')
    expect(editor.onCommand).toHaveBeenCalledWith(action)
    expect(editor.onRun).not.toHaveBeenCalled()
  })

  it('suggère aussi les mots-clés du langage en dehors de la palette', async () => {
    expect((await complete('sql', 'SEL')).labels).toContain('SELECT')
    expect((await complete('python', 'pri')).labels).toContain('print')
    expect((await complete('typescript', 'int')).labels).toContain('interface')
    expect((await complete('javascript', 'ventes.ma')).labels).toContain('map')
    expect((await complete('typescript', 'console.lo')).labels).toContain('log')
    expect((await complete('python', 'ventes.ap')).labels).toContain('append')
  })
})

describe('Référencer un résultat du carnet', () => {
  it('insère l’accès Rust à la valeur JSON et suggère ses méthodes de lecture', async () => {
    const editor = await complete('rust', 'let taux = @ta')
    expect(editor.choose('@taux')).toBe('let taux = inputs["taux"]')
    expect(editor.onReference).toHaveBeenCalledWith('vat')
    expect(editor.onRun).not.toHaveBeenCalled()
    const read = await complete('rust', 'inputs["taux"].as')
    expect(read.choose('as_f64')).toBe('inputs["taux"].as_f64()')
    expect(read.labels).not.toContain('map')
    expect((await complete('rust', 'autre.')).labels).not.toContain('as_f64')
  })

  it('exclut la cellule elle-même, les notes et les dépendants transitifs', () => {
    const { doc, cell } = fixture('javascript', '@')
    expect(referenceCandidates(doc, cell).map((item) => item.name)).toEqual(['ventes', 'taux'])
    expect(referenceCandidates(doc, doc.cells[1])).toEqual([])
  })

  it('insère une citation dynamique sans ajouter de dépendance à une note', async () => {
    const editor = await complete('markdown', 'Mes ventes @ve')
    expect(editor.choose('@ventes')).toBe('Mes ventes {{ventes}}')
    expect(editor.onReference).not.toHaveBeenCalled()
    expect((await complete('markdown', 'mail@ve')).labels).toEqual([])
  })

  it('relie le code à la cellule sélectionnée par son identifiant et conserve le texte après le curseur', async () => {
    const editor = await complete('python', 'len(@ve)', 7)
    expect(editor.labels).toEqual(['@ventes'])
    expect(editor.onReference).not.toHaveBeenCalled()
    expect(editor.choose('@ventes')).toBe('len(ventes)')
    expect(editor.onReference).toHaveBeenCalledWith('prices')
    expect(editor.onRun).not.toHaveBeenCalled()
  })

  it('lit la valeur d’un paramètre en SQL', async () => {
    const editor = await complete('sql', 'SELECT 42 * @ta')
    expect(editor.choose('@taux')).toBe('SELECT 42 * (SELECT value FROM taux)')
    expect(editor.onReference).toHaveBeenCalledWith('vat')
  })
})

function pythonResult({ doc, outputs }: ReturnType<typeof fixture>) {
  doc.cells.push({ id: 'tax', name: 'tarifs', type: 'python', source: '', dependsOn: [] })
  outputs.tax = {
    value: 42,
    stdout: '',
    ms: 1,
    revision: 3,
    functions: [
      { name: 'calculTTC', signature: 'calculTTC(prix: int) -> float', documentation: 'Prix TTC.' },
    ],
  }
}

describe('Appeler une fonction Python depuis une autre cellule', () => {
  it.each(['typescript', 'javascript'] as const)(
    'propose la documentation et insère un appel depuis %s',
    async (type) => {
      const prefix = 'const prix = '
      const editor = await complete(type, prefix + '@calc', undefined, pythonResult)
      const fn = editor.options.find((option) => option.label === '@calculTTC')
      expect(fn?.detail).toBe('Fonction Python de tarifs (v3)')
      expect(fn?.info).toContain('calculTTC(prix: int) -> float')
      expect(fn?.info).toContain('Prix TTC.')
      expect(editor.onReference).not.toHaveBeenCalled()
      expect(editor.choose('@calculTTC')).toBe(prefix + 'calculTTC()')
      expect(editor.cursor()).toBe((prefix + 'calculTTC(').length)
      expect(editor.onReference).toHaveBeenCalledWith('tax', 'calculTTC', 'calculTTC')
      expect(editor.onRun).not.toHaveBeenCalled()
    },
  )

  it('propose également un préfixe sans @ et préserve les arguments existants', async () => {
    const editor = await complete('typescript', 'cal(19)', 3, pythonResult)
    expect(editor.choose('calculTTC')).toBe('calculTTC(19)')
    expect(editor.cursor()).toBe('calculTTC('.length)
  })

  it('conserve la valeur scalaire quand aucune fonction de la cellule n’est liée', async () => {
    const editor = await complete('javascript', '@tar', undefined, pythonResult)
    expect(editor.choose('@tarifs')).toBe('tarifs')
    expect(editor.onReference).toHaveBeenCalledWith('tax')
  })

  it('évite les noms occupés par les entrées JSON et les fonctions déjà liées', async () => {
    const editor = await complete('javascript', '@ven', undefined, (props) => {
      pythonResult(props)
      props.outputs.tax.functions![0].name = 'ventes'
      props.cell.dependsOn = ['prices', 'other']
      props.doc.cells.push({ id: 'other', type: 'python', name: 'autre', source: '', dependsOn: [] })
      props.cell.bindings = [{ cellId: 'other', name: 'vente', alias: 'tarifs_ventes' }]
    })
    expect(editor.choose('@ventes', 'Fonction Python de tarifs (v3)')).toBe('tarifs_ventes_2()')
    expect(editor.onReference).toHaveBeenCalledWith('tax', 'ventes', 'tarifs_ventes_2')
  })

  it('reprend un alias existant et masque la variable JSON de la cellule liée par fonction', async () => {
    const editor = await complete('typescript', '@', undefined, (props) => {
      pythonResult(props)
      props.cell.dependsOn = ['tax']
      props.cell.bindings = [{ cellId: 'tax', name: 'calculTTC', alias: 'calcul_client' }]
    })
    expect(editor.labels).not.toContain('@tarifs')
    expect(editor.choose('@calculTTC')).toBe('calcul_client()')
    expect(editor.onReference).toHaveBeenCalledWith('tax', 'calculTTC', 'calcul_client')
  })

  it('ignore les résultats périmés, en erreur, en aval et les appels dans une chaîne', async () => {
    for (const patch of [{ stale: true }, { error: 'Erreur' }]) {
      const editor = await complete('javascript', '@cal', undefined, (props) => {
        pythonResult(props)
        props.outputs.summary = props.outputs.tax
        props.outputs.tax = { ...props.outputs.tax, ...patch }
      })
      expect(editor.labels).not.toContain('@calculTTC')
    }
    for (const type of ['sql', 'python', 'markdown'] as const) {
      expect((await complete(type, '@cal', undefined, pythonResult)).labels).not.toContain('@calculTTC')
    }
    for (const source of ['objet.cal', '"cal', '// cal']) {
      expect((await complete('javascript', source, undefined, pythonResult)).labels).not.toContain(
        'calculTTC',
      )
    }
  })
})

function rustResult({ doc, outputs }: ReturnType<typeof fixture>) {
  doc.cells.push({ id: 'risk', name: 'finance', type: 'rust', source: '', dependsOn: [] })
  outputs.risk = {
    value: 42,
    stdout: '',
    ms: 1,
    revision: 3,
    functions: [
      { name: 'calcul', signature: 'calcul(prix: i32) -> i32', documentation: 'Prix net.' },
      { name: 'double', signature: 'double(n: f64) -> f64', documentation: '' },
    ],
  }
}

describe('Appeler une fonction Rust depuis une autre cellule', () => {
  it.each(['typescript', 'javascript'] as const)(
    'distingue la valeur de la fonction et attend une sélection explicite en %s',
    async (type) => {
      const editor = await complete(type, '@fin', undefined, rustResult)
      const fn = editor.options.find((item) => item.label === '@finance.calcul')
      expect(fn?.detail).toBe('Fonction Rust de finance (v3)')
      expect(fn?.info).toContain('calcul(prix: i32) -> i32')
      expect(fn?.info).toContain('Prix net.')
      expect(editor.onReference).not.toHaveBeenCalled()
      expect(editor.choose('@finance.calcul')).toBe('finance.calcul()')
      expect(editor.cursor()).toBe('finance.calcul('.length)
      expect(editor.onReference).toHaveBeenCalledWith('risk', 'calcul', 'finance.calcul')
      expect(editor.onRun).not.toHaveBeenCalled()
      const value = await complete(type, '@fin', undefined, rustResult)
      expect(value.choose('@finance')).toBe('finance')
      expect(value.onReference).toHaveBeenCalledWith('risk')
    },
  )

  it('complète les membres Rust après le point et préserve les arguments', async () => {
    const prefix = 'const prix = finance.'
    const member = await complete('typescript', prefix + 'ca(42)', prefix.length + 2, rustResult)
    expect(member.labels).toContain('calcul')
    expect(member.labels).not.toContain('map')
    expect(member.choose('calcul')).toBe(prefix + 'calcul(42)')
    expect(member.cursor()).toBe((prefix + 'calcul(').length)
    expect(member.onReference).toHaveBeenCalledWith('risk', 'calcul', 'finance.calcul')
    for (const search of ['@finance.ca', '@cal']) {
      const explicit = await complete('javascript', search, undefined, rustResult)
      expect(explicit.choose('@finance.calcul')).toBe('finance.calcul()')
    }
  })

  it('garde le même préfixe après renommage et protège la liaison en cas de réutilisation du nom', async () => {
    const renamed = (props: ReturnType<typeof fixture>) => {
      rustResult(props)
      props.cell.dependsOn = ['risk']
      props.cell.bindings = [{ cellId: 'risk', name: 'double', alias: 'ancien.double' }]
      props.doc.cells.push({ id: 'income', name: 'ancien', type: 'rust', source: '', dependsOn: [] })
      props.outputs.income = props.outputs.risk
    }
    const editor = await complete('typescript', 'ancien.', undefined, renamed)
    expect(editor.choose('calcul')).toBe('ancien.calcul()')
    expect(editor.onReference).toHaveBeenCalledWith('risk', 'calcul', 'ancien.calcul')
    const aliases = await complete('typescript', '@', undefined, renamed)
    expect(aliases.labels).not.toContain('@ancien')
    expect(aliases.labels).not.toContain('@finance')
    expect(aliases.choose('@ancien_2.calcul')).toBe('ancien_2.calcul()')
    expect(aliases.onReference).toHaveBeenCalledWith('income', 'calcul', 'ancien_2.calcul')
  })

  it('ignore les résultats périmés et les appels dans du texte ou sur un autre objet', async () => {
    for (const source of ['"finance.', '// finance.', 'objet.finance.', '// @finance.']) {
      const editor = await complete('javascript', source, undefined, rustResult)
      expect(editor.options.some((option) => option.detail?.includes('Fonction Rust'))).toBe(false)
    }
    for (const source of ['finance.', '@calc']) {
      const editor = await complete('typescript', source, undefined, (props) => {
        rustResult(props)
        props.outputs.risk.stale = true
      })
      expect(editor.options.some((option) => option.detail?.includes('Fonction Rust'))).toBe(false)
    }
  })
})

function linkedTable({ cell, outputs }: ReturnType<typeof fixture>) {
  cell.dependsOn = ['prices']
  outputs.prices = {
    value: [
      { id: 1, 'Prix TTC': 42, 'un "titre"': 1 },
      { id: 2, quantité: 4, order: 1 },
    ],
    stdout: '',
    ms: 0,
  }
}

function salesVersions({ doc, sqlVersions }: ReturnType<typeof fixture>) {
  const sales = doc.cells[1]
  sqlVersions.registry.record(sales, { value: [{ id: 1 }], ms: 1 }, [])
  sqlVersions.registry.record(sales, { value: [{ id: 1 }, { id: 2 }], ms: 1 }, [])
}

describe('Choisir une version SQL après le nom de la table', () => {
  it('propose une vue automatique pour une lecture DuckDB uniquement', async () => {
    const preview = (props: ReturnType<typeof fixture>) => {
      const sales = props.doc.cells[1]
      sales.type = 'sql'
      sales.engine = 'duckdb'
      linkedTable(props)
      props.outputs.prices.view = true
    }
    const sql = await complete('sql', 'SELECT * FROM @ven', undefined, preview)
    expect(sql.choose('@ventes', 'Vue DuckDB')).toBe('SELECT * FROM ventes')
    for (const source of ['UPDATE @ven', 'INSERT INTO @ven', 'DELETE FROM @ven'])
      expect((await complete('sql', source, undefined, preview)).labels).toEqual([])
    expect((await complete('python', '@ven', undefined, preview)).labels).not.toContain('@ventes')
  })

  it('propose la vue et ses colonnes en lecture, sans proposer de figer ou de modifier son aperçu', async () => {
    const asView = (props: ReturnType<typeof fixture>) => {
      salesVersions(props)
      const sales = props.doc.cells[1]
      sales.type = 'sql'
      sales.engine = 'duckdb'
      sales.view = true
      linkedTable(props)
    }
    const editor = await complete('sql', 'SELECT * FROM @ven', undefined, asView)
    expect(editor.choose('@ventes', 'Vue DuckDB')).toBe('SELECT * FROM ventes')
    expect(editor.onReference).toHaveBeenCalledWith('prices')
    const columns = await complete('sql', 'SELECT ventes.', undefined, asView)
    expect(columns.choose('Prix TTC', 'Colonne de la vue ventes')).toBe('SELECT ventes."Prix TTC"')
    for (const source of ['FROM ventes@', 'UPDATE @ven', 'INSERT INTO @ven', 'DELETE FROM @ven']) {
      const suggestions = await complete('sql', source, undefined, asView)
      expect(suggestions.labels).toEqual([])
    }
    const python = await complete('python', '@ven', undefined, asView)
    expect(python.choose('@ventes', 'Vue DuckDB complète avec Podman')).toBe('ventes')
    expect(python.onReference).toHaveBeenCalledWith('prices')
    for (const type of ['markdown', 'typescript'] as const) {
      expect((await complete(type, '@ven', undefined, asView)).labels).not.toContain('@ventes')
    }
  })

  it.each(['UPDATE ', 'INSERT INTO ', 'DELETE FROM '])(
    'lie une cible modifiable après %s',
    async (prefix) => {
      const editor = await complete('sql', prefix + '@', undefined, ({ doc }) => {
        doc.cells.push({
          id: 'csv',
          name: 'fichier',
          type: 'data',
          source: '',
          delimited: 'csv',
          dependsOn: [],
        })
      })
      expect(editor.labels).toEqual(['@ventes'])
      expect(editor.choose('@ventes')).toBe(prefix + 'ventes')
      expect(editor.onReference).toHaveBeenCalledWith('prices')
    },
  )
  it('propose les colonnes à modifier et les versions en lecture seule', async () => {
    const target = await complete('sql', 'DELETE FROM ventes@', undefined, salesVersions)
    expect(target.labels).not.toContain('@v1')
    const copy = await complete(
      'sql',
      'INSERT INTO ventes SELECT * FROM ventes@',
      undefined,
      salesVersions,
    )
    expect(copy.labels).toEqual(['@v2', '@v1'])
    const update = await complete('sql', 'UPDATE ventes SET ', undefined, linkedTable)
    expect(update.labels).toContain('Prix TTC')
    expect(update.choose('Prix TTC')).toBe('UPDATE ventes SET "Prix TTC"')
  })
  it('propose les instantanés persistants même sans historique de session', async () => {
    const editor = await complete('sql', 'SELECT * FROM ventes@', undefined, ({ doc, sqlVersions }) => {
      const id = 'a'.repeat(64)
      Object.assign(doc.cells[1], { delimited: 'csv', lakeId: id })
      sqlVersions.sqlHistory.remember(
        id,
        [4, 2, 1],
        [
          { version: 4, at: '2026-12-29T10:20:00.000Z', changed: 2 },
          { version: 2, at: '2026-12-29T10:10:00.000Z', changed: 1 },
          { version: 1, at: '2026-12-29T09:00:00.000Z' },
        ],
      )
    })
    expect(editor.labels).toEqual(['@v4', '@v2', '@v1'])
    expect(editor.options[0].detail).toMatch(/2026.*2 lignes modifiées/)
    expect(editor.options[1].detail).toContain('1 ligne modifiée')
    expect(editor.options[2].detail).toContain('import')
    expect(editor.choose('@v2')).toBe('SELECT * FROM ventes@v2')
    expect(editor.onReference).toHaveBeenCalledWith('prices')
    expect(editor.onRun).not.toHaveBeenCalled()
  })

  it('propose les versions récentes en premier et lie seulement au choix, sans exécuter', async () => {
    const editor = await complete('sql', 'SELECT * FROM ventes@', undefined, salesVersions)
    expect(editor.labels).toEqual(['@v2', '@v1'])
    expect(editor.options[0].detail).toMatch(/^2 lignes, .*\d\d:\d\d:\d\d/)
    expect(editor.onReference).not.toHaveBeenCalled()
    expect(editor.choose('@v1')).toBe('SELECT * FROM ventes@v1')
    expect(editor.onReference).toHaveBeenCalledWith('prices')
    expect(editor.onRun).not.toHaveBeenCalled()
  })

  it.each(['@', '@V', '@v1'])('remplace la version entière après %s et garde l’alias', async (part) => {
    const start = 'SELECT * FROM clients JOIN "VENTES"'
    const end = ' AS v ON v.id = clients.id'
    const source = start + (part === '@V' ? '@V12' : '@v12') + end
    const editor = await complete('sql', source, start.length + part.length, salesVersions)
    expect(editor.labels).toEqual(part === '@v1' ? ['@v1'] : ['@v2', '@v1'])
    expect(editor.choose('@v1')).toBe(start + '@v1' + end)
    expect(editor.cursor()).toBe(start.length + 3)
  })

  it('privilégie le numéro exact parmi les versions du même préfixe', async () => {
    const editor = await complete('sql', 'SELECT * FROM ventes@v1', undefined, (props) => {
      for (let i = 0; i < 6; i++) salesVersions(props)
    })
    expect(editor.labels).toEqual(['@v1', '@v12', '@v11', '@v10'])
  })

  it.each([
    'SELECT ventes@',
    "SELECT 'FROM ventes@",
    'SELECT 1 -- JOIN ventes@',
    'SELECT 1 /* FROM ventes@',
    'SELECT * FROM schema.ventes@',
    'SELECT * FROM inconnue@',
    'SELECT * FROM ventes@v3',
    'SELECT * FROM ventes WHERE id = ventes@v',
  ])('ne suggère aucune version pour %s', async (source) => {
    const editor = await complete('sql', source, undefined, salesVersions)
    expect(editor.labels).toEqual([])
  })

  it('ignore les valeurs simples et les aperçus, y compris si la source est devenue un fichier lié', async () => {
    for (const linked of [true, false]) {
      const editor = await complete('sql', 'FROM ventes@', undefined, ({ doc, sqlVersions }) => {
        const [_, sales] = doc.cells
        sqlVersions.registry.record(sales, { value: linked ? [{}] : 42, ms: 0 }, [])
        sqlVersions.registry.record({ ...sales, delimited: 'csv' }, { value: [{}], ms: 0 }, [])
        if (linked) sales.delimited = 'csv'
      })
      expect(editor.labels).toEqual([])
    }
  })

  it('ne propose pas les versions évincées et vérifie encore la disponibilité au choix', async () => {
    const source = 'SELECT * FROM ventes@'
    const editor = await complete('sql', source, undefined, (props) => {
      props.sqlVersions.registry = new RevisionRegistry(20)
      salesVersions(props)
    })
    expect(editor.labels).toEqual(['@v2'])
    editor.sqlVersions.registry.clear()
    expect(editor.choose('@v2')).toBe(source)
    expect(editor.onReference).not.toHaveBeenCalled()
  })

  it('ne rattache à la session que la version explicitement choisie', async () => {
    const source = 'SELECT * FROM ventes@v1 a JOIN ventes@v2 b ON a.id = b.id'
    const editor = await complete('sql', source, source.indexOf('@') + 1, (props) => {
      salesVersions(props)
      props.sqlVersions.sqlHistory = new SqlHistory(props.doc)
    })
    const { sqlHistory } = editor.sqlVersions
    expect(editor.options[1].detail).toBe('Relier à cette session')
    expect(sqlHistory.detached(editor.cell)).toBe(true)
    expect(editor.choose('@v1')).toBe(source)
    expect(sqlHistory.detachedVersion(editor.cell.id, 'ventes', 1)).toBe(false)
    expect(sqlHistory.detachedVersion(editor.cell.id, 'ventes', 2)).toBe(true)
    expect(sqlHistory.detached(editor.cell)).toBe(true)
  })
})

describe('Écrire une requête sur les tableaux du carnet', () => {
  function revisedColumns({ cell, doc, outputs, sqlVersions }: ReturnType<typeof fixture>) {
    cell.dependsOn = ['prices']
    const table = doc.cells[1]
    const registry = sqlVersions.registry
    registry.record(
      table,
      {
        ms: 1,
        value: [],
        schema: {
          format: 'duckdb',
          columns: [
            { name: 'id', type: 'BIGINT' },
            { name: 'Prix net', type: 'DECIMAL(14,2)' },
          ],
        },
      },
      [],
    )
    const latest: Output = {
      revision: 2,
      ms: 1,
      stdout: '',
      value: [],
      schema: {
        format: 'arrow',
        columns: [
          { name: 'id', type: 'INT64' },
          { name: 'jour', type: 'DATE' },
        ],
      },
    }
    registry.record(table, latest, [])
    outputs[table.id] = latest
    vi.spyOn(registry, 'history').mockImplementation(() => {
      throw new Error('Lecture globale')
    })
    const read = registry.get.bind(registry)
    vi.spyOn(registry, 'get').mockImplementation((id, version) => {
      const entry = read(id, version)
      if (entry)
        Object.defineProperty(entry, 'value', {
          get() {
            throw new Error('Valeur décodée')
          },
        })
      return entry
    })
  }

  it('propose les types natifs même sur un SELECT vide sans parcourir le tableau', async () => {
    const editor = await complete('sql', 'SELECT ventes.', undefined, (props) => {
      revisedColumns(props)
      Object.defineProperty(props.outputs.prices, 'value', {
        get() {
          throw new Error('Lecture de lignes')
        },
      })
    })
    expect(editor.choose('jour', 'Colonne de ventes (v2), DATE')).toBe('SELECT ventes.jour')
    expect(editor.sqlVersions.registry.get).not.toHaveBeenCalled()
    expect(editor.labels).not.toContain('Prix net')
  })

  it('complète les 128 colonnes typées avec les seules clés de la première ligne native', async () => {
    const names = Array.from({ length: 140 }, (_, i) => 'champ_' + i)
    const rows = [Object.fromEntries(names.map((name) => [name, null]))]
    Object.defineProperty(rows, 1, {
      get() {
        throw new Error('Deuxième ligne lue')
      },
    })
    const editor = await complete('sql', 'SELECT ventes.', undefined, (props) => {
      linkedTable(props)
      props.outputs.prices.value = rows
      props.outputs.prices.schema = {
        format: 'duckdb',
        truncated: true,
        columns: names.slice(0, 128).map((name) => ({ name, type: 'BIGINT' })),
      }
    })
    expect(editor.labels.filter((name) => name.startsWith('champ_'))).toEqual(names)
    expect(editor.options.find((option) => option.label === 'champ_127')?.detail).toContain('BIGINT')
    expect(editor.choose('champ_139', 'Colonne de ventes')).toBe('SELECT ventes.champ_139')
  })

  it('complète un schéma tronqué de table vide sans écraser ses types natifs', async () => {
    const editor = await complete('sql', 'SELECT ventes.', undefined, (props) => {
      linkedTable(props)
      Object.assign(props.outputs.prices, {
        value: [],
        schema: { format: 'arrow', truncated: true, columns: [{ name: 'id', type: 'INT64' }] },
        emptySchema: [
          { name: 'id', type: 'BIGINT' },
          { name: 'prix', type: 'DOUBLE' },
        ],
      })
    })
    expect(editor.options.find((option) => option.label === 'id')?.detail).toContain('INT64')
    expect(editor.choose('prix', 'Colonne de ventes, DOUBLE')).toBe('SELECT ventes.prix')
  })

  it('ne complète jamais un préfixe historique avec les clés du dernier résultat', async () => {
    const editor = await complete(
      'sql',
      'SELECT ventes. FROM ventes@v1',
      'SELECT ventes.'.length,
      (props) => {
        linkedTable(props)
        props.sqlVersions.registry.record(
          props.doc.cells[1],
          {
            value: [],
            ms: 1,
            schema: { format: 'duckdb', truncated: true, columns: [{ name: 'ancien', type: 'DATE' }] },
          },
          [],
        )
      },
    )
    expect(editor.labels).toContain('ancien')
    expect(editor.labels).not.toContain('Prix TTC')
  })

  it.each(['ventes@v1', '"VENTES"@V1', 'ventes VERSION AS OF 1'])(
    'propose les colonnes de %s sans consulter les valeurs ni les autres révisions',
    async (table) => {
      const source = 'SELECT v. FROM ' + table + ' AS v'
      const editor = await complete('sql', source, 'SELECT v.'.length, revisedColumns)
      expect(editor.labels).not.toContain('jour')
      expect(editor.choose('Prix net', 'Colonne de ventes@v1, DECIMAL(14,2)')).toBe(
        source.replace('v.', 'v."Prix net"'),
      )
      expect(editor.sqlVersions.registry.get).toHaveBeenCalledExactlyOnceWith('prices', 1)
    },
  )

  it('distingue deux versions de la même table jointes par leurs alias', async () => {
    const suffix = ' FROM ventes@v1 a JOIN ventes@v2 b ON a.id = b.id'
    const editor = await complete('sql', 'SELECT i' + suffix, 'SELECT i'.length, revisedColumns)
    expect(editor.choose('id', 'Colonne de ventes@v1, BIGINT')).toBe('SELECT a.id' + suffix)
    const right = await complete('sql', 'SELECT b.' + suffix, 'SELECT b.'.length, revisedColumns)
    expect(right.choose('id', 'Colonne de ventes@v2, INT64')).toBe('SELECT b.id' + suffix)
    expect(right.labels).not.toContain('Prix net')
  })

  it('respecte la cible courante de SET et ignore les versions dans les commentaires', async () => {
    const update = 'UPDATE ventes SET  FROM ventes@v1 AS avant'
    const editor = await complete('sql', update, 'UPDATE ventes SET '.length, revisedColumns)
    expect(editor.labels).toContain('jour')
    expect(editor.labels).not.toContain('Prix net')
    const sql = 'SELECT v. FROM ventes /* JOIN ventes@v1 */ AS v'
    const current = await complete('sql', sql, 'SELECT v.'.length, revisedColumns)
    expect(current.labels).toContain('jour')
    expect(current.sqlVersions.registry.get).not.toHaveBeenCalled()
  })

  it('ne propose pas de colonnes pour un ancien aperçu ou une révision évincée', async () => {
    for (const preview of [true, false]) {
      const source = 'SELECT ventes. FROM ventes@v1'
      const result = await complete('sql', source, 'SELECT ventes.'.length, (props) => {
        linkedTable(props)
        const registry = new RevisionRegistry(preview ? 100 : 0)
        props.sqlVersions.registry = registry
        const table = props.doc.cells[1]
        registry.record(
          preview ? { ...table, delimited: 'tsv' } : table,
          { value: [{ ancien: 42 }], ms: 1 },
          [],
        )
      })
      expect(result.labels).not.toContain('ancien')
      expect(result.labels).not.toContain('Prix TTC')
    }
  })

  it('ignore les versions absentes ou détachées au lieu de suggérer le résultat courant', async () => {
    for (const version of [0, 1, 3]) {
      const source = 'SELECT * FROM ventes@v' + version + ' WHERE '
      const editor = await complete('sql', source, undefined, (props) => {
        revisedColumns(props)
        if (version === 1) props.sqlVersions.sqlHistory = new SqlHistory(props.doc)
      })
      expect(editor.labels).not.toContain('jour')
      expect(editor.labels).not.toContain('Prix net')
    }
  })

  it('vérifie la version DuckLake indépendamment du numéro de révision en mémoire', async () => {
    const lake = (props: ReturnType<typeof fixture>) => {
      revisedColumns(props)
      const id = 'a'.repeat(64)
      Object.assign(props.doc.cells[1], { lakeId: id, delimited: 'csv' })
      props.outputs.prices.lake = { tableId: id, version: 7, versions: [7, 2], total: 0 }
    }
    const result = await complete('sql', 'SELECT * FROM ventes@v7 WHERE ', undefined, lake)
    expect(result.labels).toContain('jour')
    expect(result.sqlVersions.registry.get).not.toHaveBeenCalled()
    const missing = await complete('sql', 'SELECT * FROM ventes@v2 WHERE ', undefined, lake)
    expect(missing.labels).not.toContain('jour')
  })

  it.each(['SELECT * FROM ve', 'SELECT * FROM @ve', 'SELECT * FROM factures JOIN ve'])(
    'propose une table non liée et la relie lors du choix dans %s',
    async (source) => {
      const editor = await complete('sql', source)
      const label = source.includes('@') ? '@ventes' : 'ventes'
      expect(editor.choose(label)).toBe(source.replace(/@?ve$/, 'ventes'))
      expect(editor.onReference).toHaveBeenCalledWith('prices')
    },
  )

  it('protège les identifiants réservés et les guillemets SQL', async () => {
    expect(sqlIdentifier('prix')).toBe('prix')
    expect(sqlIdentifier('ORDER')).toBe('"ORDER"')
    expect(sqlIdentifier('un "titre"')).toBe('"un ""titre"""')
    const editor = await complete('sql', 'SELECT * FROM @or', undefined, ({ doc }) => {
      doc.cells[1].name = 'order'
    })
    expect(editor.choose('@order')).toBe('SELECT * FROM "order"')
  })

  it('suggère les colonnes de toutes les lignes liées et gère un guillemet déjà ouvert', async () => {
    const editor = await complete('sql', 'SELECT ', undefined, linkedTable)
    expect(editor.labels).toEqual(expect.arrayContaining(['Prix TTC', 'quantité', 'order']))
    expect(editor.choose('Prix TTC')).toBe('SELECT "Prix TTC"')
    const quoted = await complete('sql', 'SELECT "un " FROM ventes', 'SELECT "un '.length, linkedTable)
    expect(quoted.choose('un "titre"')).toBe('SELECT "un ""titre""" FROM ventes')
  })

  it('qualifie les colonnes communes et respecte les alias de table', async () => {
    const join = (props: ReturnType<typeof fixture>) => {
      linkedTable(props)
      props.cell.dependsOn.push('clients')
      props.doc.cells.push({ id: 'clients', name: 'clients', type: 'data', source: '', dependsOn: [] })
      props.outputs.clients = { value: [{ id: 7, prenom: 'Ana' }], stdout: '', ms: 0 }
    }
    const sql = ' FROM ventes AS v JOIN clients c'
    const editor = await complete('sql', 'SELECT i' + sql, 'SELECT i'.length, join)
    expect(editor.choose('id', 'Colonne de ventes')).toBe('SELECT v.id' + sql)
    const qualified = await complete('sql', 'SELECT c.' + sql, 'SELECT c.'.length, join)
    expect(qualified.labels).not.toContain('Prix TTC')
    expect(qualified.choose('prenom')).toBe('SELECT c.prenom' + sql)
  })

  it('ne propose pas de colonnes périmées, en erreur, non tabulaires ou non liées', async () => {
    for (const patch of [{ stale: true }, { error: 'Erreur' }, { value: [1, 2] }]) {
      const editor = await complete('sql', 'SELECT pr', undefined, (props) => {
        linkedTable(props)
        props.outputs.prices = { ...props.outputs.prices, ...patch }
      })
      expect(editor.labels).not.toContain('Prix TTC')
    }
    const unlinked = await complete('sql', 'SELECT pr', undefined, (props) => {
      linkedTable(props)
      props.cell.dependsOn = []
    })
    expect(unlinked.labels).not.toContain('Prix TTC')
  })
})
