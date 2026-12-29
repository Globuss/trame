import { lazy, Suspense, type ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { Note } from '../OutputView'
import { IconButton } from '../Common'
import type { CellViewState } from './useCellView'

const Editor = lazy(() => import('../Editor'))

export function CellEditor({ view }: { view: CellViewState }) {
  const { cell, doc, results, autoFocus, editing, actions } = view
  const { assist, upload, convert, reference, next, update, finishEditing, run } = actions
  const isMd = cell.type === 'markdown'
  return (
    <div className="min-h-11 bg-editor animate-in fade-in duration-150 [&_.cm-editor]:transition-shadow [&_.cm-focused]:shadow-[inset_3px_0_0_var(--color-ring)] [&_.cm-editor]:[font-variant-ligatures:none] @max-[545px]:[&_.cm-scroller]:text-xs [&_.cm-placeholder]:font-sans [&_.cm-placeholder]:text-ui [&_.cm-placeholder]:text-muted-foreground">
      <Suspense
        fallback={
          <pre
            className={
              isMd ? 'min-h-21 p-3 text-xs overflow-auto' : 'min-h-11 p-3 text-xs overflow-auto'
            }
          >
            {cell.source || 'Chargement de l’éditeur…'}
          </pre>
        }
      >
        <Editor
          cell={cell}
          doc={doc}
          outputs={results}
          sqlVersions={cell.type === 'sql' ? view.session : undefined}
          queryKernel={(...args) => view.session.queryKernel(...args)}
          autoDetect={isMd && autoFocus}
          onCommand={(what, csv) => (what === 'ai' ? assist() : upload(csv))}
          onConvert={convert}
          onReference={reference}
          onJump={actions.jump}
          onNext={next}
          onChange={update}
          applyFormat={view.applyFormat}
          onFormat={view.formatting.supported ? view.formatting.format : undefined}
          onImage={actions.attachImage}
          onRun={isMd ? finishEditing : run}
          autoFocus={autoFocus || (editing && !!cell.source)}
        />
      </Suspense>
    </div>
  )
}

export function NotePreview({
  view,
  menu,
  children,
}: {
  view: CellViewState
  menu: ReactNode
  children: ReactNode
}) {
  const { cell, doc, results, reading, actions } = view
  return (
    <article
      data-note=""
      className="group/note relative py-1 text-[0.96875rem] leading-relaxed wrap-anywhere text-subtle @max-[545px]:text-sm [&:has(>div:last-child>button)]:pr-16 pointer-coarse:pr-0 pointer-coarse:has-[button]:pb-7"
      aria-label={'Note ' + cell.name}
      onDoubleClick={(e) => {
        if (!reading && !(e.target as Element).closest('a,button,form')) actions.startEditing()
      }}
    >
      {children}
      <Note source={cell.source} images={cell.images} doc={doc} results={results} />
      {!reading && (
        <div className="absolute right-0 top-0 flex rounded-md bg-canvas opacity-0 transition-opacity group-hover/note:opacity-100 group-focus-within/note:opacity-100 has-[[data-state=open]]:opacity-100 pointer-coarse:top-auto pointer-coarse:-bottom-1 pointer-coarse:opacity-100">
          <IconButton label="Modifier le Markdown" onClick={actions.startEditing}>
            <Pencil />
          </IconButton>
          {menu}
        </div>
      )}
    </article>
  )
}
