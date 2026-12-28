export { encodeRequestInputs, groupBindings, validateRequest, validateResult } from './protocol'
import { supportsBrowser } from '@trame/execution-contract'
import type {
  FunctionBinding,
  KernelInputs,
  KernelLanguage,
  KernelResponse,
  KernelResult,
} from './protocol'
import { groupBindings, validateRequest } from './protocol'
export type {
  FunctionBinding,
  FunctionGroup,
  FunctionDescriptor,
  KernelInputs,
  KernelLanguage,
  KernelResult,
} from './protocol'

/** En mode interactif uniquement, conserver un worker en mémoire par langage. */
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
  ): Promise<KernelResult> {
    return new Promise((resolve, reject) => {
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
        bindings: bindings?.length ? groupBindings(bindings, inputs) : undefined,
      }
      validateRequest(request)
      if ((interactive || this.interactiveWorkers.size) && this.pending.size)
        throw new Error('Un calcul est déjà en cours.')
      if (!interactive && !analytical && this.interactiveWorkers.size) this.dispose()
      const worker =
        (interactive ? this.interactiveWorkers.get(language) : undefined) ??
        new Worker(new URL('./kernel.worker.ts', import.meta.url), { type: 'module' })
      if (interactive) this.interactiveWorkers.set(language, worker)
      const finish = (response: KernelResponse) => {
        if (!this.pending.delete(cancel)) return
        clearTimeout(timeout)
        worker.onmessage = null
        worker.onerror = null
        worker.onmessageerror = null
        if (!interactive || 'error' in response) {
          worker.terminate()
          if (interactive) this.interactiveWorkers.delete(language)
        }
        if ('error' in response)
          reject(
            new Error(
              response.error + (interactive ? '\nLe moteur de ce langage a été réinitialisé.' : ''),
            ),
          )
        else resolve(response.result)
      }
      const cancel = () => finish({ error: 'Exécution annulée.' })
      const timeout = setTimeout(() => finish({ error: 'Durée maximale dépassée (30 s).' }), 30_000)
      this.pending.add(cancel)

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
