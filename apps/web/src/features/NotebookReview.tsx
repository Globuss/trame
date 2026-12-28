import { useState } from 'react'
import { BookPlus, Eye, PencilLine, TextQuote } from 'lucide-react'
import type { Notebook } from '@trame/domain'
import { Button } from '@/components/ui/button'
import { types } from '@/lib/templates'
import { parseProposal, sampleNotebook } from './notebookProposal'

type Props = {
  source: string
  onChange: (value: string) => void
  onCreate: (doc: Notebook) => void
  running: boolean
}

function inspect(source: string): { doc?: Notebook; error?: string } {
  try {
    return { doc: parseProposal(source) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Proposition invalide.' }
  }
}

export function NotebookReview({ source, onChange, onCreate, running }: Props) {
  const [{ doc, error }, setReview] = useState(() => (source ? inspect(source) : {}))
  function edit(text: string) {
    setReview({})
    onChange(text)
  }

  if (!doc) {
    return (
      <div className="space-y-3">
        <label className="block font-medium">
          Réponse au format JSON
          <textarea
            spellCheck={false}
            value={source}
            onChange={(event) => edit(event.target.value)}
            placeholder="Collez ici le JSON renvoyé par votre assistant."
            rows={10}
            className="mt-1.5 block w-full resize-y rounded-md border p-2 font-mono text-xs leading-5 font-normal"
          />
        </label>
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {!source && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => edit(JSON.stringify(sampleNotebook, null, 2))}
          >
            <TextQuote /> Essayer avec un exemple
          </Button>
        )}
        <Button className="w-full" disabled={!source.trim()} onClick={() => setReview(inspect(source))}>
          <Eye /> Vérifier le carnet
        </Button>
        <p className="text-muted-foreground">
          Trame vérifie la structure et les dépendances sans exécuter le code.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold break-words">{doc.title}</h3>
      <p className="text-muted-foreground">
        Relisez chaque cellule. Le code et les données proposés peuvent contenir des erreurs.
      </p>
      <ol className="space-y-3">
        {doc.cells.map((cell, index) => (
          <li key={cell.id} className="overflow-hidden rounded-md border">
            <div className="space-y-1 px-2.5 py-2">
              <p className="flex items-start gap-2">
                <span className="min-w-0 flex-1 font-medium break-all">
                  {index + 1}. {cell.name}
                </span>
                <span className="text-xs leading-5 text-muted-foreground">
                  {cell.type === 'sql'
                    ? cell.engine === 'duckdb'
                      ? 'DuckDB'
                      : 'SQLite'
                    : types[cell.type]}
                </span>
              </p>
              {!!cell.dependsOn.length && (
                <p className="text-xs break-all text-muted-foreground">
                  Utilise {cell.dependsOn.join(', ')}
                </p>
              )}
            </div>
            <pre
              tabIndex={0}
              aria-label={'Contenu de ' + cell.name}
              className="max-h-56 overflow-auto border-t bg-muted p-2.5 font-mono text-xs whitespace-pre-wrap break-all"
            >
              {cell.source}
            </pre>
          </li>
        ))}
      </ol>
      <Button variant="outline" className="w-full" onClick={() => setReview({})}>
        <PencilLine /> Modifier le JSON
      </Button>
      <p className="text-muted-foreground">
        Le carnet s’ouvrira séparément, sans exécution. Le carnet actuel restera intact.
      </p>
      <Button disabled={running} className="w-full" onClick={() => onCreate(doc)}>
        <BookPlus /> Créer le carnet
      </Button>
      {running && <p role="status">Attendez la fin du calcul en cours.</p>}
    </div>
  )
}
