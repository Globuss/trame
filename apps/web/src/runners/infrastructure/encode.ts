import { MAX_METADATA, linkedFileFormat } from '@trame/execution-contract'
import { encodeRequestInputs } from '@trame/kernels'
import type { authorizeProjection } from '@/lake/storage'
import type { Calculation, RunnerProfile } from '../application/execution'

// Laisser une partie de chaque image à React, aux événements et au rendu.
const sliceMs = 4
type Projection = Awaited<ReturnType<typeof authorizeProjection>>['metadata']

// Une source Python par cellule liée, même si plusieurs fonctions sont appelées.
function* linkedInputs(
  { language, source, inputs, files, pythonBindings, relation }: Calculation,
  projection?: Projection,
): Generator<BlobPart> {
  if (relation) {
    const { name, source, inputs } = relation
    yield ',"relation":{"name":' + JSON.stringify(name) + ',"source":' + JSON.stringify(source)
    if (projection) yield ',"lake":' + JSON.stringify(projection)
    yield* linkedInputs({ language: 'duckdb', source, inputs, files })
  }
  if (pythonBindings?.length) {
    yield ',"pythonBindings":['
    for (const [index, group] of pythonBindings.entries()) {
      if (index) yield ','
      yield JSON.stringify(group)
    }
    yield ']'
  }
  yield ',"inputs":{'
  for (const { key, data } of encodeRequestInputs({
    language,
    source,
    inputs,
    bindings: pythonBindings,
    files: !relation && Object.keys(files).length ? files : undefined,
  })) {
    yield key
    yield data
  }
  yield '}}'
}

export async function encode(
  profile: RunnerProfile,
  request: Calculation,
  signal: AbortSignal,
  projection?: Projection,
) {
  signal.throwIfAborted()
  const { language, source, files } = request
  const attachments = Object.entries(files)
  if (
    Boolean(projection) !== Boolean(request.relation?.lake) ||
    (projection &&
      (language !== 'python' ||
        attachments.length ||
        request.session ||
        request.parquet ||
        Object.keys(request.relation!.inputs).length))
  )
    throw new Error(
      'Utilisez une seule vue DuckLake, sans fichier supplémentaire, en mode reproductible.',
    )
  const parts: BlobPart[] = []
  let start = performance.now()
  for (const fragment of linkedInputs(request, projection)) {
    parts.push(fragment)
    if (performance.now() - start >= sliceMs) {
      // Une vraie tâche permet au navigateur de traiter un arrêt entre deux sources.
      await new Promise<void>((resume) => setTimeout(resume, 0))
      signal.throwIfAborted()
      start = performance.now()
    }
  }
  const header = JSON.stringify({
    profile: profile.id,
    ticket: request.ticket,
    rustModules: request.rustModules,
    publication: request.publication,
    pythonSession: request.pythonSession,
    session: request.session,
    parquet: request.parquet,
    allowPreview: request.allowPreview,
    version: profile.version,
    language,
    source,
    files: attachments.map(([name, file]) => {
      const format = linkedFileFormat(file.name)
      return { name, size: file.size, ...(format !== 'parquet' && { format }) }
    }),
  })
  // Assembler les sources et entrées avant l'accolade finale, sans réencoder les valeurs.
  const metadata = new Blob([header.slice(0, -1), ...parts])
  if (metadata.size > MAX_METADATA) throw new Error('Le bloc de calcul dépasse 12 Mio.')
  const size = new ArrayBuffer(4)
  new DataView(size).setUint32(0, metadata.size)
  // Le contenu des fichiers liés reste référencé directement par le Blob.
  const contents = request.parquet?.action === 'read' ? [] : attachments.map(([, file]) => file)
  return new Blob([size, metadata, ...contents], {
    type: 'application/octet-stream',
  })
}
