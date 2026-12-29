export {
  encodeRequestInputs,
  groupBindings,
  livePythonBindings,
  validateRequest,
  validateResult,
} from './protocol'
import { supportsBrowser } from '@trame/execution-contract'
import type {
  FunctionBinding,
  KernelInputs,
  KernelLanguage,
  KernelResponse,
  KernelResult,
} from './protocol'
import { groupBindings, livePythonBindings, validateRequest } from './protocol'
export type {
  FunctionBinding,
  FunctionGroup,
  FunctionDescriptor,
  KernelInputs,
  KernelLanguage,
  KernelResult,
} from './protocol'

/** En interactif, les deux contextes QuickJS partagent le worker Python pour leurs appels synchrones. */
export class KernelSession {
  private readonly pending = new Set<() => void>()
  private readonly interactiveWorkers = new Map<KernelLanguage, Worker>()

  run(
    language: KernelLanguage,
    source: string,
    inputs: KernelInputs,
    interactive = false,
    bindings?: FunctionBinding[],
    files?: Record<string, File>,
    allowPreview = false,
    signal?: AbortSignal,
  ): Promise<KernelResult> {
    return new Promise((resolve, reject) => {
      signal?.throwIfAborted()
      if (!supportsBrowser(language))
        throw new Error('Choisissez un environnement Podman compatible pour exécuter cette cellule.')
      const analytical = language === 'duckdb'
      if (analytical) interactive = false
      const request = {
        language,
        source,
        inputs,
        interactive,
        files,
        ...(analytical && allowPreview && { allowPreview: true }),
        bindings: !interactive && bindings?.length ? groupBindings(bindings, inputs) : undefined,
        live: interactive && bindings?.length ? livePythonBindings(bindings, inputs) : undefined,
      }
      validateRequest(request)
      if ((interactive || this.interactiveWorkers.size) && this.pending.size)
        throw new Error('Un calcul est déjà en cours.')
      if (!interactive && !analytical && this.interactiveWorkers.size) this.dispose()
      const key = language === 'javascript' || language === 'typescript' ? 'python' : language
      const worker =
        (interactive ? this.interactiveWorkers.get(key) : undefined) ??
        new Worker(new URL('./kernel.worker.ts', import.meta.url), { type: 'module' })
      if (interactive) this.interactiveWorkers.set(key, worker)
      const finish = (response: KernelResponse) => {
        if (!this.pending.delete(cancel)) return
        signal?.removeEventListener('abort', cancel)
        clearTimeout(timeout)
        worker.onmessage = null
        worker.onerror = null
        worker.onmessageerror = null
        if (!interactive || ('error' in response && !response.languageReset)) {
          worker.terminate()
          if (interactive) this.interactiveWorkers.delete(key)
        }
        if ('error' in response) {
          const reset =
            key === 'python' && !response.languageReset
              ? 'Les moteurs Python, JavaScript et TypeScript ont été réinitialisés.'
              : 'Le moteur de ce langage a été réinitialisé.'
          reject(new Error(response.error + (interactive ? '\n' + reset : '')))
        } else resolve(response.result)
      }
      const cancel = () => finish({ error: 'Exécution annulée.' })
      const timeout = setTimeout(() => finish({ error: 'Durée maximale dépassée (30 s).' }), 30_000)
      this.pending.add(cancel)
      signal?.addEventListener('abort', cancel, { once: true })

      worker.onmessage = (event: MessageEvent<KernelResponse>) => finish(event.data)
      worker.onerror = (event) =>
        finish({ error: event.message || 'Impossible de démarrer le moteur local.' })
      worker.onmessageerror = () => finish({ error: 'Le résultat de la cellule est illisible.' })
      try {
        worker.postMessage(request)
      } catch {
        finish({ error: 'Impossible de transmettre les entrées de cette cellule.' })
      }
    })
  }

  dispose(): void {
    for (const cancel of this.pending) cancel()
    for (const worker of this.interactiveWorkers.values()) worker.terminate()
    this.interactiveWorkers.clear()
  }
}
