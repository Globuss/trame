import type { DragEvent } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { createFileDrop, preventFileNavigation } from './useFileDrop'

const file = new File(['id\n1'], 'ventes.csv')

function drag(kinds = ['file'], files?: File[], types = ['Files']) {
  const transfer = {
    types,
    items: kinds.map((kind) => ({ kind })),
    dropEffect: 'none',
    get files() {
      if (!files) throw new Error('Lecture des fichiers avant le dépôt')
      return files
    },
  }
  return {
    target: new EventTarget(),
    relatedTarget: null,
    dataTransfer: transfer,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as DragEvent
}

function setup() {
  const notify = vi.fn()
  const drop = createFileDrop(notify)
  const options = { disabled: false, onFile: vi.fn(), onError: vi.fn() }
  return { ...drop, ...options, notify, ...drop.handlers(options) }
}

describe('Déposer un fichier dans le carnet ou le dialogue', () => {
  it('protège le carnet contre un dépôt hors cible sans intercepter les déplacements internes', () => {
    const file = drag()
    file.dataTransfer.dropEffect = 'copy'
    preventFileNavigation(file)
    expect(file.preventDefault).toHaveBeenCalledOnce()
    expect(file.dataTransfer.dropEffect).toBe('none')
    const cell = drag(['string'], undefined, ['application/x-trame-cell'])
    preventFileNavigation(cell)
    expect(cell.preventDefault).not.toHaveBeenCalled()
  })

  it('garde le même état au passage entre enfants et disparaît à la sortie', () => {
    const zone = setup()
    const first = drag(['string', 'file'])
    const second = drag()
    zone.onDragEnterCapture(first)
    zone.onDragEnterCapture(second)
    zone.onDragLeaveCapture(first)
    for (let i = 0; i < 10; i++) zone.onDragOverCapture(second)
    expect(zone.notify.mock.calls).toEqual([['ready']])
    expect(second.dataTransfer.dropEffect).toBe('copy')
    zone.onDragLeaveCapture(second)
    expect(zone.notify.mock.calls).toEqual([['ready'], ['idle']])
    expect(zone.onFile).not.toHaveBeenCalled()
  })

  it('capture le dépôt avant l’éditeur et vérifie les fichiers réels même sans aperçu', () => {
    const zone = setup()
    zone.onDragOverCapture(drag([]))
    const event = drag([], [file])
    zone.onDropCapture(event)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(zone.onFile).toHaveBeenCalledWith(file)
    expect(zone.notify.mock.calls).toEqual([['ready'], ['idle']])
    expect(zone.onError).not.toHaveBeenCalled()
  })

  it.each([0, 2])('refuse un lot de %i fichiers sans en importer une partie', (count) => {
    const zone = setup()
    zone.onDragOverCapture(drag(['file', 'string', 'file']))
    expect(zone.notify).toHaveBeenCalledWith('multiple')
    zone.onDropCapture(drag([], Array(count).fill(file)))
    expect(zone.onFile).not.toHaveBeenCalled()
    expect(zone.onError).toHaveBeenCalledWith('Déposez un seul fichier à la fois.')
    expect(zone.notify).toHaveBeenLastCalledWith('idle')
  })

  it('annule une seule fois et bloque la navigation pendant une lecture', () => {
    const zone = setup()
    const event = drag()
    zone.onDragEnterCapture(event)
    zone.reset()
    zone.reset()
    const disabled = zone.handlers({ ...zone, disabled: true })
    disabled.onDragOverCapture(event)
    expect(event.dataTransfer.dropEffect).toBe('none')
    const dropped = drag([], [file])
    disabled.onDropCapture(dropped)
    expect(dropped.preventDefault).toHaveBeenCalled()
    expect(zone.notify.mock.calls).toEqual([['ready'], ['idle']])
    expect(zone.onFile).not.toHaveBeenCalled()
    expect(zone.onError).not.toHaveBeenCalled()
  })

  it.each(['text/plain', 'application/x-trame-cell'])('laisse passer %s', (type) => {
    const zone = setup()
    const event = drag(['string'], undefined, [type])
    zone.onDragEnterCapture(event)
    zone.onDragOverCapture(event)
    zone.onDropCapture(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(zone.notify).not.toHaveBeenCalled()
  })
})
