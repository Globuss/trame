import { describe, expect, it, vi } from 'vitest'
import { paletteIndex, searchPalette, type PaletteProps } from './palette'

function setup(appMode = false) {
  const createNotebook = vi.fn()
  const jump = vi.fn()
  const run = vi.fn()
  const add = vi.fn()
  const cells = Array.from({ length: 500 }, (_, i) => ({
    name: i === 499 ? 'evolution_ventes' : 'mesure_' + i,
    type: 'sql',
    id: String(i),
    get source() {
      throw new Error('Lecture inattendue du code')
    },
  }))
  const props = {
    navigation: { jump, mode: appMode ? 'app' : 'edit', appMode },
    workspace: {
      createNotebook,
      run,
      canRun: true,
      blocks: new Map(),
      state: { doc: { cells } },
      books: [],
    },
    files: { busy: false },
    add,
  } as unknown as PaletteProps
  const index = paletteIndex(props)
  return {
    createNotebook,
    jump,
    run,
    add,
    search: (q: string) => searchPalette(index, q).flatMap((group) => group.items),
  }
}

describe('Palette de commandes', () => {
  it('crée directement un carnet depuis les commandes', () => {
    const { createNotebook, search } = setup()
    search('nouveau carnet')[0].perform()
    expect(createNotebook).toHaveBeenCalledOnce()
  })

  it('permet d’ajouter une cellule Rust en édition sans lancer de calcul', () => {
    const { add, run, search } = setup()
    search('ajouter rust')[0].perform()
    expect(add).toHaveBeenCalledWith('rust', 500)
    expect(run).not.toHaveBeenCalled()
    expect(setup(true).search('ajouter rust')).toEqual([])
  })

  it('limite les lignes rendues et trouve la dernière cellule sans lire les sources', () => {
    const { jump, run, search } = setup()
    expect(search('').filter((item) => 'type' in item)).toHaveLength(12)
    expect(search('evolution_ventes')).toHaveLength(1)
    expect(search('Évolution SQL')).toHaveLength(1)
    expect(search('aucun résultat')).toHaveLength(0)
    expect(search('charger excel')[0]?.id).toBe('import')
    expect(jump).not.toHaveBeenCalled()
    search('#500')[0].perform()
    expect(jump).toHaveBeenCalledWith('499')
    expect(run).not.toHaveBeenCalled()
  })

  it('ne propose pas le contenu du carnet en mode Application', () => {
    const { search } = setup(true)
    expect(search('ventes')).toEqual([])
    expect(search('variables')).toEqual([])
    expect(search('importer')).toEqual([])
    expect(search('rapport PDF')[0]?.id).toBe('report')
  })
})
