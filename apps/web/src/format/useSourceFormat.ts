import { useEffect, useEffectEvent, useState } from 'react'
import { toast } from 'sonner'
import { canFormat, type FormatRequest, type FormatResult } from './contract'

export function useSourceFormat(
  { type, source, engine }: FormatRequest,
  disabled: boolean,
  apply: (text: string) => void,
) {
  const [job, setJob] = useState<FormatRequest>()
  const supported = canFormat(type)
  const available = supported && !disabled && !job && !!source.trim()

  const finish = useEffectEvent((request: FormatRequest, result: FormatResult) => {
    if (job !== request) return
    setJob(undefined)
    if (disabled || request.source !== source || request.type !== type || request.engine !== engine)
      return
    if ('error' in result) toast.error(result.error)
    else if (result.source === source) toast.info('Le texte est déjà formaté.')
    else apply(result.source)
  })

  useEffect(() => {
    if (!job) return
    // Toute saisie pendant le formatage annule le travail en cours.
    if (disabled || job.source !== source || job.type !== type || job.engine !== engine) {
      setJob(undefined)
      return
    }
    const fail = () =>
      finish(job, { error: 'Le formateur est indisponible. Réessayez dans un instant.' })
    let worker: Worker
    try {
      worker = new Worker(new URL('./format.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      fail()
      return
    }
    worker.onmessage = ({ data }: MessageEvent<FormatResult>) => finish(job, data)
    worker.onerror = fail
    worker.onmessageerror = fail
    const timer = setTimeout(
      () => finish(job, { error: 'Formatage trop long. Le texte est resté intact.' }),
      15000,
    )
    worker.postMessage(job)
    return () => {
      clearTimeout(timer)
      worker.terminate()
    }
  }, [job, type, source, engine, disabled])

  return {
    supported,
    available,
    busy: !!job,
    format() {
      if (available) setJob({ type, source, engine })
    },
  }
}
