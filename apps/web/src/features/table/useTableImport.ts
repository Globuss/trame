import { useEffect, useRef, useState } from 'react'
import type { Sheet, ImportedTable, ImportReader, Preview } from '@/imports/contract'
import { asError } from '@/lib/session'

function invalidHeader(sheet: Sheet, value?: number) {
  return !!sheet.header && (!value || !Number.isInteger(value) || value < 1 || value > sheet.header.last)
}

export function useTableImport(
  sheets: Sheet[],
  reader: ImportReader,
  commit: (tables: ImportedTable[]) => void,
) {
  const [index, focus] = useState(0)
  const [checked, choose] = useState(new Set([0]))
  const [headers, change] = useState(() => sheets.map((s) => s.header?.initial))
  // Ne jamais afficher, même brièvement, les valeurs de la feuille précédente.
  const [preview, display] = useState<{ index: number; header?: number; sample: Preview }>()
  const [error, fail] = useState('')
  const [busy, working] = useState(false)
  const active = useRef(true)
  const sheet = sheets[index]
  const header = headers[index]
  const sample = preview?.index === index && preview.header === header ? preview.sample : undefined
  const invalid = sheets.findIndex((s, i) => {
    return checked.has(i) && invalidHeader(s, headers[i])
  })
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    let current = true
    display(undefined)
    fail('')
    if (sheet.header && invalidHeader(sheet, header)) {
      fail('Choisissez une ligne entre 1 et ' + sheet.header.last + '.')
      return
    }
    const timer = setTimeout(
      () => {
        void reader.preview({ index, header }).then(
          (data) => {
            if (current) display({ index, header, sample: data })
          },
          (e) => {
            if (current) fail(asError(e))
          },
        )
      },
      header === sheet.header?.initial ? 0 : 80,
    )
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [reader, index, sheet, header])
  function toggle(position: number) {
    const next = new Set(checked)
    if (next.has(position)) next.delete(position)
    else next.add(position)
    choose(next)
    focus(position)
  }
  async function submit() {
    if (invalid >= 0) {
      focus(invalid)
      return
    }
    working(true)
    fail('')
    try {
      const selection = sheets.flatMap((_, i) =>
        checked.has(i) ? [{ index: i, header: headers[i] }] : [],
      )
      const tables = await reader.collect(selection)
      if (active.current) commit(tables)
    } catch (e) {
      if (active.current) {
        fail(asError(e))
        working(false)
      }
    }
  }

  return {
    index,
    focus,
    checked,
    choose,
    sheet,
    header,
    change,
    sample,
    error,
    busy,
    invalid,
    toggle,
    submit,
  }
}
