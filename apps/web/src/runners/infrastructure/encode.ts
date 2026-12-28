import { MAX_METADATA } from '@trame/execution-contract'
import { encodeRequestInputs } from '@trame/kernels'
import type { Calculation, RunnerProfile } from '../application/execution'

// Laisser une partie de chaque image à React, aux événements et au rendu.
const sliceMs = 4

export async function encode(profile: RunnerProfile, request: Calculation, signal: AbortSignal) {
  signal.throwIfAborted()
  const { language, source, inputs, files } = request
  const attachments = Object.entries(files)
  const fragments = encodeRequestInputs({
    language,
    source,
    inputs,
    files: attachments.length ? files : undefined,
  })
  const parts: BlobPart[] = []
  let start = performance.now()
  for (const { key, data } of fragments) {
    parts.push(key, data)
    if (performance.now() - start >= sliceMs) {
      // Une vraie tâche permet au navigateur de traiter un arrêt entre deux tables.
      await new Promise<void>((resume) => setTimeout(resume, 0))
      signal.throwIfAborted()
      start = performance.now()
    }
  }
  const header = JSON.stringify({
    profile: profile.id,
    ticket: request.ticket,
    rustModules: request.rustModules,
    session: request.session,
    parquet: request.parquet,
    version: profile.version,
    language,
    source,
    files: attachments.map(([name, file]) => ({ name, size: file.size })),
  })
  // Ajouter le champ inputs avant l'accolade finale sans réencoder les valeurs.
  const metadata = new Blob([header.slice(0, -1), ',"inputs":{', ...parts, '}}'])
  if (metadata.size > MAX_METADATA) throw new Error('Le bloc de calcul dépasse 12 Mio.')
  const size = new ArrayBuffer(4)
  new DataView(size).setUint32(0, metadata.size)
  // Le contenu des fichiers Parquet reste référencé directement par le Blob.
  const contents = request.parquet?.action === 'read' ? [] : attachments.map(([, file]) => file)
  return new Blob([size, metadata, ...contents], {
    type: 'application/octet-stream',
  })
}
