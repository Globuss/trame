import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { expect, it, vi } from 'vitest'
import { kernelCompletion } from './kernelCompletion'

it('interroge le moteur sur demande avec uniquement le symbole et un curseur Unicode', async () => {
  const state = EditorState.create({ doc: 'confidentiel = 42\n𐐀.pr' })
  const query = vi.fn(async () => ['prix', '<img>', 2, 'x()'])
  const complete = kernelCompletion('python', () => query)
  const pos = state.doc.length
  expect(await complete(new CompletionContext(state, pos, false))).toBeNull()
  expect(query).not.toHaveBeenCalled()
  const result = await complete(new CompletionContext(state, pos, true))
  expect(query).toHaveBeenCalledWith('python', 'complete', '𐐀.pr', 4)
  expect(result?.from).toBe(pos - 2)
  expect(result?.options.map((c) => c.label)).toEqual(['prix'])
})
