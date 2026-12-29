import {
  isLakeResult,
  isLakeRevision,
  isSessionId,
  isValidCellName,
  type LakeChange,
  type LakeRequest,
  type LinkedFileFormat,
  type RelationPlan,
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

async function send(request: LakeRequest, file?: File, signal?: AbortSignal) {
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
    signal,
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

async function access(request: LakeRequest, file?: File, signal?: AbortSignal) {
  const result = await send(request, file, signal)
  if (!result) throw new Error('La table est indisponible.')
  return result
}

const prefix = 'trame:ducklake:1:'
const slot = (binding: string) => prefix + binding
const updated = (binding: string) => 'trame:ducklake:changed:' + binding
function key(binding: string) {
  const id = localStorage.getItem(slot(binding))
  if (!isSessionId(id))
    throw new Error(
      'Table absente de ce navigateur. Rouvrez la sauvegarde du carnet dans le navigateur d’origine.',
    )
  return id
}

// Une référence publique identifie la table, sans conférer l'accès au volume.
// Le préfixe distingue cette empreinte du nom calculé par l’adaptateur Podman.
async function fingerprint(id: string) {
  const bytes = new TextEncoder().encode('trame:table:v1/' + id)
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function matchingKey(binding: string, expected?: string) {
  const id = key(binding)
  if (expected !== undefined && ((await fingerprint(id)) !== expected || key(binding) !== id))
    throw new Error('La table d’origine a été remplacée. Ses versions ne sont plus accessibles ici.')
  return id
}

// Autorisation éphémère, limitée à l'adaptateur HTTP. La clé reste hors
// du plan de calcul et la liaison du carnet ne quitte pas cet onglet.
export async function authorizeProjection({
  binding,
  alias,
  tableId,
  version,
}: NonNullable<RelationPlan['lake']>) {
  if (!isLakeRevision({ tableId, version }) || !isValidCellName(alias))
    throw new Error('Vérifiez la table et la version de la vue DuckLake.')
  const id = await matchingKey(binding, tableId)
  return {
    metadata: { id, alias, tableId, version },
    check() {
      if (key(binding) !== id) throw new Error('La table d’origine a été remplacée pendant le calcul.')
    },
  }
}

export const lake = {
  async identity(binding: string) {
    return fingerprint(key(binding))
  },
  watch(notebook: string, invalidate: (cellId?: string, correction?: boolean) => void) {
    const keys = [slot(notebook + '/'), updated(notebook + '/')]
    const listener = (event: StorageEvent) => {
      if (event.key === null) return invalidate()
      for (const key of keys) {
        if (!event.key.startsWith(key)) continue
        if (key === keys[1] && !event.newValue) return
        invalidate(event.key.slice(key.length), key === keys[1])
      }
    }
    window.addEventListener('storage', listener)
    return () => window.removeEventListener('storage', listener)
  },
  subscribe(binding: string, clear: () => void) {
    function invalidate(event: StorageEvent) {
      if (event.key === null || event.key === slot(binding) || event.key === updated(binding)) clear()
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
      const result = await access({ id, action: 'import', format }, file)
      if (key(binding) !== id) throw new Error('La liaison a changé pendant l’import.')
      return result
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
  async read(binding: string, version?: number, sql?: string, identity?: string) {
    return lake.query(binding, identity, version, sql)
  },
  async query(
    binding: string,
    identity: string | undefined,
    version?: number,
    sql?: string,
    alias?: string,
    signal?: AbortSignal,
  ) {
    const id = await matchingKey(binding, identity)
    const result = await access({ id, action: 'read', version, sql, alias }, undefined, signal)
    if (key(binding) !== id || (version !== undefined && result.version !== version))
      throw new Error('La table ou sa version a changé pendant la lecture.')
    return result
  },
  async replace(binding: string, change: LakeChange, identity?: string) {
    const id = await matchingKey(binding, identity)
    const result = await access({ ...change, id, action: 'replace' })
    if (key(binding) !== id) throw new Error('La liaison a changé pendant la correction.')
    if (result.changed) {
      // Prévenir les autres onglets sans y enregistrer la valeur modifiée.
      try {
        localStorage.setItem(updated(binding), String(result.version))
        localStorage.removeItem(updated(binding))
      } catch {
        // La correction a déjà été validée sur le serveur.
      }
    }
    return result
  },
  async remove(binding: string, identity?: string) {
    const id = await matchingKey(binding, identity)
    await send({ action: 'remove', id })
    if (localStorage.getItem(slot(binding)) === id) localStorage.removeItem(slot(binding))
  },
}
