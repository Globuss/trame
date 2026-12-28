import { exportMarkdown } from './exportMarkdown'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  applyCommand,
  openNotebook,
  parseNotebook,
  serializeApplication,
  serializeNotebook,
  serializeTemplate,
  type Cell,
} from '@trame/domain'
import { Note } from '@/features/OutputView'
import { Report } from '@/features/Report'
import { ImageHistory } from '@/features/useNoteImages'
import { cellCommands } from '@/features/cell/commands'
import { Session } from './session'
import { exportJupyter, importJupyter } from './jupyter'
import { blank, makeCell } from './templates'
import { isNoteImage, readNoteImage } from './noteImages'

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const url = 'data:image/png;base64,' + png
function fixture() {
  const note: Cell = {
    ...makeCell('markdown', 'schema', '![Carte de France](attachment:carte.png)'),
    images: { 'carte.png': url },
  }
  return blank('Résultats', [note])
}
const imageFile = () =>
  new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'privé.png', { type: 'image/png' })

describe('Images intégrées aux notes', () => {
  it('n’insère ni nom de fichier ni octets dans le texte Markdown', async () => {
    const file = imageFile()
    expect(isNoteImage(file)).toBe(true)
    const { source, images } = await readNoteImage(file)
    expect(source).toMatch(/^!\[Image\]\(attachment:img-[0-9a-f]{8}\.png\)$/)
    expect(Object.values(images)).toEqual([url])
    expect(JSON.stringify({ source, images })).not.toContain('privé')
  })
  it('ne traite pas les SVG, les fichiers déguisés, les images trop grandes ou trop lourdes', async () => {
    const svg = new File(['<svg/>'], 'test.svg', { type: 'image/svg+xml' })
    expect(isNoteImage(svg)).toBe(false)
    await expect(readNoteImage(svg)).rejects.toThrow(/PNG/)
    await expect(readNoteImage(new File(['<svg/>'], 'test.png'))).rejects.toThrow(/illisible/)
    await expect(
      readNoteImage(new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'test.webp')),
    ).rejects.toThrow(/2 Mio/)
    const large = await imageFile().arrayBuffer()
    new DataView(large).setUint32(16, 20000)
    await expect(readNoteImage(new File([large], 'test.png'))).rejects.toThrow(/mégapixels/)
  })
  it('affiche la pièce jointe dans la note et le rapport, sans charger de source distante ou de données arbitraires', () => {
    const doc = fixture()
    const { source, images } = doc.cells[0]
    const note = renderToStaticMarkup(
      createElement(Note, {
        source:
          source +
          ' ![Autre](https://visite.test/a.png) ![URL](' +
          url +
          ') ![SVG](data:image/svg+xml;base64,AAAA)',
        images,
      }),
    )
    expect(note.match(/<img /g)).toHaveLength(1)
    expect(note).toContain('alt="Carte de France"')
    expect(note).toContain(url)
    expect(note).not.toContain('visite.test')
    expect(renderToStaticMarkup(createElement(Report, { doc, results: {}, close: vi.fn() }))).toContain(
      url,
    )
  })
  it('ne stocke qu’une fois les images répétées dans un export Markdown', () => {
    const doc = fixture()
    doc.cells[0].source += '\n' + doc.cells[0].source
    const text = exportMarkdown(doc)
    expect(text.match(/data:image/g)).toHaveLength(1)
    expect(text).toContain('[trame-1-1]: ' + url)
    expect(text).toContain('![Carte de France][trame-1-1]')
  })
  it('préserve les images des notes dans les exports locaux sans duplication dans les métadonnées Jupyter', () => {
    const doc = fixture()
    expect(parseNotebook(serializeTemplate(doc))).toEqual(doc)
    expect(openNotebook(serializeApplication(doc)).notebook).toEqual(doc)
    const file = exportJupyter(doc)
    expect(file).not.toContain('data:image')
    const raw = JSON.parse(file)
    expect(raw.cells[0].metadata.trame.images).toBeUndefined()
    expect(raw.cells[0].attachments).toEqual({ 'carte.png': { 'image/png': png } })
    expect(importJupyter(file, 'essai.ipynb')).toEqual({ doc, warnings: [] })
    delete raw.metadata.trame
    raw.cells[0].attachments['autre.svg'] = { 'image/svg+xml': 'AAAA' }
    const imported = importJupyter(JSON.stringify(raw), 'essai.ipynb')
    expect(imported.doc.cells[0].images).toEqual(doc.cells[0].images)
    expect(imported.warnings.length).toBeGreaterThan(0)
  })
  it('valide les types, la signature des pièces et les clés à l’ouverture du carnet', () => {
    const doc = fixture()
    for (const value of [
      'https://visite.test/a.png',
      'data:image/png;base64,AAAA',
      'data:image/svg+xml;base64,AAAA',
      'data:image/webp;base64,' + png,
    ]) {
      doc.cells[0].images = { 'carte.png': value }
      expect(() => parseNotebook(JSON.stringify(doc))).toThrow(/Image/)
    }
    const script = fixture()
    script.cells[0].type = 'typescript'
    expect(() => serializeNotebook(script)).toThrow(/notes/)
  })
  it('ajoute le texte et les pixels en une commande et restaure les deux avec annuler et rétablir', async () => {
    const note = makeCell('markdown', 'note', 'Bilan')
    const kernel = { run: vi.fn(), dispose: vi.fn() }
    const session = new Session(blank('Document', [note]), false, kernel)
    const { source, images } = await readNoteImage(imageFile())
    const dispatch = vi.spyOn(session, 'dispatch')
    cellCommands(note, 0, session).attachImage('Bilan\n' + source, images)
    expect(dispatch).toHaveBeenCalledTimes(1)
    const current = () => session.snapshot().doc.cells[0]
    expect(current().images).toEqual(images)
    expect(Object.isFrozen(current().images)).toBe(true)
    const history = new ImageHistory()
    history.remember(current().images)
    session.undo()
    expect(current()).toEqual(note)
    expect(history.restore(source, current().images)).toEqual(images)
    session.undo(true)
    expect(current().images).toEqual(images)
    expect(history.restore(source, current().images)).toBeUndefined()
    const saved = current().images
    cellCommands(current(), 0, session).update(source.replace('Image', 'Résultats du mois'))
    expect(current().images).toBe(saved)
    cellCommands(current(), 0, session).update('Sans image')
    expect(current().images).toBeUndefined()
    expect(serializeNotebook(session.snapshot().doc)).not.toContain(png)
    expect(kernel.run).not.toHaveBeenCalled()
  })
  it('supprime les images lors de la conversion de la note', () => {
    const doc = fixture()
    const { notebook } = applyCommand(doc, {
      type: 'convert',
      to: 'python',
      id: doc.cells[0].id,
      source: '42',
      dependsOn: [],
    })
    expect(notebook.cells[0].images).toBeUndefined()
  })
})
