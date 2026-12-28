import { ariaShortcut } from '@/lib/shortcuts'
import { createElement, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { markdown } from '@codemirror/lang-markdown'
import { EditorState, type Extension, type TransactionSpec } from '@codemirror/state'
import { keymap, type EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { blank, makeCell } from '@/lib/templates'
import { Note } from './OutputView'
import { useNoteTools } from './NoteToolbar'
import {
  activeFormats,
  editLink,
  formatNote,
  insertValue,
  readLink,
  type NoteFormat,
} from './noteFormatting'

const language = markdown()

function select(doc: string, anchor = 0, head = doc.length) {
  return EditorState.create({ doc, selection: { anchor, head }, extensions: [language] })
}

function apply(state: EditorState, format: NoteFormat) {
  const change = state.update(formatNote(state, format))
  expect(change.changes.invert(state.doc).apply(change.newDoc).toString()).toBe(state.doc.toString())
  return change.state
}

function render(source: string) {
  return renderToStaticMarkup(createElement(Note, { source }))
}

describe('Mettre en forme une note sans connaître Markdown', () => {
  it('conserve les espaces extérieurs, sélectionne le texte utile et retire le gras au second clic', () => {
    const source = 'Le bilan mensuel'
    const bold = apply(select(source, 2, 9), 'bold')
    expect(bold.doc.toString()).toBe('Le **bilan** mensuel')
    expect(activeFormats(bold)).toContain('bold')
    expect(bold.sliceDoc(bold.selection.main.from, bold.selection.main.to)).toBe('bilan')
    expect(render(bold.doc.toString())).toContain('<strong>bilan</strong>')
    expect(apply(bold, 'bold').doc.toString()).toBe(source)
  })
  it('combine italique et gras sur le mot au curseur et conserve le reste du texte', () => {
    const italic = apply(select('Prix HT', 2, 2), 'italic')
    const both = apply(italic, 'bold')
    expect(render(both.doc.toString())).toContain('<em><strong>Prix</strong></em> HT')
    expect(activeFormats(both)).toEqual(expect.arrayContaining(['bold', 'italic']))
    expect(apply(both, 'italic').doc.toString()).toBe('**Prix** HT')
  })
  it('offre un texte de départ déjà sélectionné quand la note est vide', () => {
    const state = apply(select(''), 'bold')
    const next = state.update(state.replaceSelection('Prévision')).state
    expect(next.doc.toString()).toBe('**Prévision**')
  })
  it('reconnaît aussi la syntaxe Markdown saisie à la main', () => {
    expect(apply(select('A __valider__', 5, 5), 'bold').doc.toString()).toBe('A valider')
    expect(apply(select('_Urgent_'), 'italic').doc.toString()).toBe('Urgent')
  })
  it('passe du titre au sous-titre puis au paragraphe sans accumuler les marques', () => {
    const title = apply(select('Indicateurs\nTexte', 4, 4), 'heading')
    expect(title.doc.toString()).toBe('# Indicateurs\nTexte')
    const subtitle = apply(title, 'subheading')
    expect(render(subtitle.doc.toString())).toContain('<h2>Indicateurs</h2>')
    expect(apply(subtitle, 'subheading').doc.toString()).toBe('Indicateurs\nTexte')
  })
  it('formate plusieurs lignes, exclut la ligne suivante et permet de changer de type de liste', () => {
    const source = 'Mars\nAvril\nMai'
    const bullets = apply(select(source, 0, 11), 'bullets')
    expect(bullets.doc.toString()).toBe('- Mars\n- Avril\nMai')
    const numbered = apply(bullets, 'numbered')
    expect(numbered.doc.toString()).toBe('1. Mars\n2. Avril\nMai')
    expect(apply(numbered, 'numbered').doc.toString()).toBe(source)
  })
  it('conserve le contenu d’une liste citée et son indentation', () => {
    const source = '- France\n  - Lille'
    const quoted = apply(select(source), 'quote')
    expect(quoted.doc.toString()).toBe('> - France\n  > - Lille')
    expect(apply(quoted, 'quote').doc.toString()).toBe(source)
  })
  it('place le curseur après le marqueur de liste dans une nouvelle note', () => {
    const state = apply(select(''), 'bullets')
    expect(state.update(state.replaceSelection('Lille')).newDoc.toString()).toBe('- Lille')
  })
})

describe('Conserver des références dynamiques', () => {
  it('met en forme une référence de colonne entière même si le curseur est sur son libellé', () => {
    const state = select('Montant {{ventes[2]["Prix TTC"]}}', 24, 24)
    const bold = apply(state, 'bold')
    expect(bold.doc.toString()).toBe('Montant **{{ventes[2]["Prix TTC"]}}**')
  })
  it('remplace le texte sélectionné par le nom de cellule et utilise le rendu habituel dans l’aperçu', () => {
    const state = select('Bilan du jour', 6)
    const inserted = state.update(insertValue(state, 'ventes')).state
    expect(inserted.doc.toString()).toBe('Bilan {{ventes}}')
    const note = makeCell('markdown', 'bilan', apply(inserted, 'bold').doc.toString())
    const table = makeCell('data', 'ventes', '[]')
    const doc = blank('Bilan', [note, table])
    const preview = (n: number) =>
      renderToStaticMarkup(
        createElement(Note, {
          source: note.source,
          doc,
          results: { [table.id]: { value: Array(n).fill({}), ms: 1, stdout: '' } },
        }),
      )
    expect(note.source).toBe('Bilan **{{ventes}}**')
    expect(preview(1)).toContain('<strong>1 ligne</strong>')
    expect(preview(3)).toContain('<strong>3 lignes</strong>')
  })
})

describe('Insérer et modifier un lien', () => {
  it('préremplit le texte, échappe les caractères spéciaux et permet de retirer le lien', () => {
    const state = select('Voir mon [rapport]', 5)
    const link = readLink(state)
    expect(link.label).toBe('mon [rapport]')
    const doc = state
      .update(editLink(link, link.label, 'https://exemple.test/bilan (mai)'))
      .newDoc.toString()
    expect(render(doc)).toContain('href="https://exemple.test/bilan%20%28mai%29"')
    const next = select(doc, 8, 8)
    const existing = readLink(next)
    expect(existing.address).toContain('exemple.test')
    expect(existing.label).toBe('mon [rapport]')
    expect(next.update(editLink(existing, existing.label, null)).newDoc.toString()).toBe(
      state.doc.toString(),
    )
  })
  it.each(['', 'exemple.test', 'javascript:alert(1)', 'data:text/plain,bonjour', 'file:///dossier'])(
    'refuse les adresses hors HTTP et HTTPS, cas %#',
    (address) => {
      const state = select('Lien')
      expect(() => editLink(readLink(state), 'Lien', address)).toThrow(/https/)
    },
  )
})

function tools(type: 'markdown' | 'python') {
  const cell = makeCell(type, 'bilan', 'Texte')
  let extension: Extension = []
  function Harness() {
    const controls = useNoteTools(cell, blank('Essai', [cell]))
    extension = controls.extension
    return createElement(Fragment, null, controls.toolbar, controls.preview)
  }
  const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(Harness)))
  return { html, extension }
}

describe('Utiliser la barre de mise en forme au clavier', () => {
  it('nomme chaque action et réserve la barre aux notes', () => {
    const { html } = tools('markdown')
    expect(html).toContain('role="toolbar"')
    for (const action of [
      'Titre',
      'Sous-titre',
      'Gras',
      'Italique',
      'Liste à puces',
      'Liste numérotée',
      'Citation',
      'Lien',
      'Insérer une valeur',
      'Aperçu de la note',
    ]) {
      expect(html).toContain('aria-label="' + action + '"')
    }
    expect(html).toContain('aria-keyshortcuts="' + ariaShortcut('bold') + '"')
    expect(html).toContain('aria-keyshortcuts="' + ariaShortcut('link') + '"')
    expect(tools('python').html).toBe('')
  })
  it('applique le raccourci de gras et redonne le focus à la note', () => {
    const state = EditorState.create({
      doc: 'Total',
      extensions: [language, tools('markdown').extension],
    })
    const actions = state.facet(keymap).flat()
    expect(actions.map((action) => action.key)).toEqual(
      expect.arrayContaining(['Mod-b', 'Mod-i', 'Mod-Shift-k']),
    )
    let value = ''
    const focus = vi.fn()
    const view = {
      state,
      focus() {
        focus()
      },
      dispatch(spec: TransactionSpec) {
        value = state.update(spec).newDoc.toString()
      },
    }
    expect(actions.find((action) => action.key === 'Mod-b')?.run?.(view as EditorView)).toBe(true)
    expect(focus).toHaveBeenCalledOnce()
    expect(value).toBe('**Total**')
  })
})
