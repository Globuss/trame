import { useState } from 'react'
import { IndentIncrease, LoaderCircle, Play, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { useSourceFormat } from '@/format/useSourceFormat'
import { ariaShortcut, isFormatShortcut } from '@/lib/shortcuts'
import { Button } from '@/components/ui/button'
import * as ui from '@/components/ui/notebook'
import type { LakeState } from './useLake'

export function LakeQueryForm({
  version,
  state,
  initial,
}: {
  version: number
  state: Pick<LakeState, 'busy' | 'read'>
  initial?: string
}) {
  const [sql, setSql] = useState(initial ?? 'SELECT count(*) AS total FROM donnees')
  const [original, setOriginal] = useState<string>()
  const maxLength = 16384
  const formatting = useSourceFormat(
    { type: 'sql', engine: 'duckdb', source: sql },
    state.busy,
    (text) => {
      if (text.length > maxLength) {
        toast.error('La requête formatée dépasserait la limite de 16 384 caractères.')
        return
      }
      setOriginal(sql)
      setSql(text)
    },
  )
  const query = sql.trim()
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (query && !state.busy) state.read(version, query)
      }}
    >
      <label className={ui.formField}>
        Interroger la copie en SQL
        <textarea
          className="mt-1.5 block min-h-17 w-full resize-y rounded-md border border-input bg-editor p-2.5 font-mono text-ui font-normal text-heading"
          spellCheck={false}
          maxLength={maxLength}
          aria-keyshortcuts={ariaShortcut('format')}
          disabled={state.busy}
          value={sql}
          onKeyDown={(event) => {
            if (!isFormatShortcut(event.nativeEvent)) return
            event.preventDefault()
            formatting.format()
          }}
          onChange={(event) => {
            setOriginal(undefined)
            setSql(event.target.value)
          }}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" type="submit" disabled={!query || state.busy}>
          <Play /> Exécuter
        </Button>
        {original !== undefined ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={state.busy}
            onClick={() => {
              setSql(original)
              setOriginal(undefined)
            }}
          >
            <Undo2 /> Annuler le formatage
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={!formatting.available}
            onClick={formatting.format}
          >
            {formatting.busy ? (
              <LoaderCircle className="motion-safe:animate-spin" />
            ) : (
              <IndentIncrease />
            )}
            Formater
          </Button>
        )}
        <span className="text-xs text-subtle">
          Une requête SELECT sur <code>donnees</code>, jusqu’à 1 000 lignes.
        </span>
      </div>
    </form>
  )
}
