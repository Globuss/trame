import {
  isLakeResult,
  isSessionId,
  type LakeChange,
  type LakeRequest,
  type LinkedFileFormat,
  MAX_LAKE_FILE,
} from '@trame/execution-contract'

class TableError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }

  get importRefused() {
    // Dans l’API locale, 503 (stockage indisponible) et 507 (espace temporaire)
    // précèdent la création du volume. Un 502 ou 504 peut suivre une écriture.
    return this.status < 500 || this.status === 503 || this.status === 507
  }
}

async function send(request: LakeRequest, file?: File) {
  const meta = new TextEncoder().encode(JSON.stringify(request))
  const length = new DataView(new ArrayBuffer(4))
  length.setUint32(0, meta.byteLength)
  // Les octets restent dans le fichier, sans lecture JS ni encodage base64.
  const body = new Blob([length.buffer, meta, ...(file ? [file] : [])], {
    type: 'application/octet-stream',
  })
  const response = await fetch('/api/lake', {
    method: 'POST',
    headers: { 'X-Trame-Run': '1' },
    body,
    redirect: 'error',
    mode: 'same-origin',
    cache: 'no-store',
  }).catch(() => {
    throw new Error('Connexion interrompue. Rouvrez la table pour vérifier sa dernière version.')
  })
  const result = await response.json().catch(() => undefined)
  if (!response.ok)
    throw new TableError(
      typeof result?.message === 'string' ? result.message : 'Le stockage local est indisponible.',
      response.status,
    )
  if (request.action === 'remove' && result?.removed === true) return
  if (!isLakeResult(result))
    throw new Error('Réponse DuckLake incomplète. Vérifiez la dernière version de la table.')
  return result
}

async function access(request: LakeRequest, file?: File) {
  const result = await send(request, file)
  if (!result) throw new Error('La table est indisponible.')
  return result
}

const slot = (binding: string) => 'trame:ducklake:1:' + binding
function key(binding: string) {
  const id = localStorage.getItem(slot(binding))
  if (!isSessionId(id)) throw new Error('Aucune copie locale pour cette cellule.')
  return id
}

export const lake = {
  subscribe(binding: string, clear: () => void) {
    function invalidate(event: StorageEvent) {
      if (event.key === null || event.key === slot(binding)) clear()
    }
    window.addEventListener('storage', invalidate)
    return () => window.removeEventListener('storage', invalidate)
  },
  async enabled() {
    const response = await fetch('/api/lake', {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    })
    return response.ok && (await response.json()).enabled === true
  },
  has(binding: string) {
    try {
      return isSessionId(localStorage.getItem(slot(binding)))
    } catch {
      return false
    }
  },
  async create(binding: string, file: File, format: LinkedFileFormat) {
    if (!file.size || file.size > MAX_LAKE_FILE)
      throw new Error('Choisissez un fichier non vide de 512 Mio maximum.')
    if (lake.has(binding)) throw new Error('Une copie existe déjà. Rouvrez la table.')
    const id = crypto.randomUUID()
    // Sauver la clé avant l'envoi pour retrouver une écriture dont la réponse a été perdue.
    try {
      localStorage.setItem(slot(binding), id)
    } catch {
      throw new Error('Autorisez le stockage local pour retrouver cette table.')
    }
    try {
      return await access({ id, action: 'import', format }, file)
    } catch (error) {
      if (
        error instanceof TableError &&
        error.importRefused &&
        localStorage.getItem(slot(binding)) === id
      )
        localStorage.removeItem(slot(binding))
      throw error
    }
  },
  async read(binding: string, version?: number, sql?: string) {
    return access({ id: key(binding), action: 'read', version, sql })
  },
  async replace(binding: string, change: LakeChange) {
    return access({ ...change, id: key(binding), action: 'replace' })
  },
  async remove(binding: string) {
    const id = key(binding)
    await send({ action: 'remove', id })
    if (localStorage.getItem(slot(binding)) === id) localStorage.removeItem(slot(binding))
  },
}
