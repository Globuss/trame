export interface RunnerJob {
  image: string
  stdin: Buffer
  memoryMiB: number
  cpus: number
  timeoutMs: number
  files: { path: string; name: string }[]
  output?: { path: string; maxBytes: number }
}

export interface KernelChannel {
  request(input: Buffer, signal: AbortSignal): Promise<Buffer>
  close(): Promise<void>
}

export interface RunnerPort {
  open?(job: RunnerJob, signal: AbortSignal, purpose?: 'caller'): Promise<KernelChannel>
  ready(signal: AbortSignal): Promise<boolean>
  execute(job: RunnerJob, signal: AbortSignal): Promise<Buffer>
}
