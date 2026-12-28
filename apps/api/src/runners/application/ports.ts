export interface RunnerJob {
  image: string
  stdin: Buffer
  memoryMiB: number
  cpus: number
  timeoutMs: number
  files: { path: string; name: string }[]
}

export interface RunnerPort {
  ready(signal: AbortSignal): Promise<boolean>
  execute(job: RunnerJob, signal: AbortSignal): Promise<Buffer>
}
