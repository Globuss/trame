import { syntaxTree } from '@codemirror/language'
import { Prec, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  closeHoverTooltips,
  hoverTooltip,
  keymap,
  type ViewUpdate,
} from '@codemirror/view'
import type { CellType } from '@trame/domain'
import { apple, bindings, shortcutText } from '@/lib/shortcuts'
import { referenceRanges, type LinkedSymbol, type ReferenceRange } from './referenceRanges'
import { referenceInfo, type ReferenceContext } from './referenceInfo'

const colors = {
  value: 'bg-active text-primary! ring-primary/15 hover:bg-primary/15',
  function: 'bg-gain-bg text-positive! ring-positive/20 hover:bg-positive/15',
}

function mark(range: ReferenceRange) {
  const { kind, cellId } = range.symbol
  return Decoration.mark({
    class: 'rounded-[3px] ring-1 transition-colors duration-150 [&_*]:text-inherit! ' + colors[kind],
    attributes: { 'data-reference': kind, 'data-source-cell': cellId },
  }).range(range.from, range.to)
}

// Le texte est inchangé. Le code copié ou soumis au moteur ne contient aucun balisage.
export function referenceMarks(
  type: CellType,
  symbols: LinkedSymbol[],
  current: () => ReferenceContext,
): Extension {
  if (!symbols.length) return []
  function read(view: EditorView) {
    const ranges = view.visibleRanges.flatMap(({ from, to }) =>
      referenceRanges(view.state, type, symbols, from, to),
    )
    return { ranges, decorations: Decoration.set(ranges.map(mark), true) }
  }
  const plugin = ViewPlugin.fromClass(
    class {
      data: ReturnType<typeof read>
      constructor(view: EditorView) {
        this.data = read(view)
      }
      update(update: ViewUpdate) {
        if (
          update.docChanged ||
          update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)
        )
          this.data = read(update.view)
      }
    },
    { decorations: (p) => p.data.decorations },
  )
  function at(view: EditorView, pos: number, side = 0) {
    return view
      .plugin(plugin)
      ?.data.ranges.find(
        (r) =>
          (pos > r.from || (pos === r.from && side >= 0)) && (pos < r.to || (pos === r.to && side <= 0)),
      )
  }
  function jump(view: EditorView, id?: string) {
    const go = current().onJump
    if (!go || !id) return false
    view.dispatch({ effects: closeHoverTooltips })
    go(id)
    return true
  }
  return [
    plugin,
    Prec.high(
      keymap.of([
        {
          key: bindings.source,
          run: (view) => jump(view, at(view, view.state.selection.main.head)?.symbol.cellId),
        },
      ]),
    ),
    Prec.high(
      EditorView.domEventHandlers({
        mousedown(event, view) {
          if (
            event.button !== 0 ||
            !(apple ? event.metaKey : event.ctrlKey) ||
            !(event.target instanceof Element)
          )
            return false
          const tag = event.target.closest<HTMLElement>('[data-source-cell]')
          if (!tag || !view.contentDOM.contains(tag) || !jump(view, tag.dataset.sourceCell)) return false
          event.preventDefault()
          return true
        },
      }),
    ),
    hoverTooltip(
      (view, pos, side) => {
        const range = at(view, pos, side)
        if (!range) return null
        const info = referenceInfo(current(), range)
        if (!info) return null
        return {
          pos: range.from,
          end: range.to,
          above: true,
          create() {
            const dom = document.createElement('div')
            dom.className =
              'max-w-[min(22rem,84vw)] space-y-1.5 rounded-lg bg-popover px-3 py-2.5 font-sans text-xs leading-normal text-subtle wrap-anywhere whitespace-normal'
            const title = document.createElement('div')
            title.className = 'flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-heading'
            const label = document.createElement('span')
            label.className = range.symbol.kind === 'function' ? 'text-positive' : 'text-primary'
            label.textContent = info.kind
            const name = document.createElement('code')
            name.textContent = info.name
            title.append(label, name)
            const details = document.createElement('div')
            details.textContent = [info.origin, info.version].filter(Boolean).join(', ')
            dom.append(title, details)
            if (info.signature) {
              const signature = document.createElement('code')
              signature.className = 'block text-heading'
              signature.textContent = info.signature
              dom.append(signature)
            }
            const go = document.createElement('button')
            go.type = 'button'
            go.className =
              'flex w-full items-center justify-between gap-5 border-t pt-2 font-medium text-primary transition-colors hover:text-heading'
            go.textContent = 'Voir la source'
            const hint = document.createElement('span')
            hint.className = 'font-normal text-muted-foreground'
            hint.textContent = (apple ? '⌘ clic' : 'Ctrl + clic') + ' ou ' + shortcutText('source')
            go.append(hint)
            go.onclick = () => jump(view, range.symbol.cellId)
            dom.append(go)
            return {
              dom,
              mount() {
                dom.parentElement?.classList.add(
                  'z-45!',
                  'rounded-lg!',
                  'border-border!',
                  'bg-popover!',
                  'shadow-flyout',
                  'motion-safe:animate-in',
                  'motion-safe:fade-in',
                  'motion-safe:duration-150',
                )
              },
            }
          },
        }
      },
      { hoverTime: 260, hideOnChange: true },
    ),
  ]
}
