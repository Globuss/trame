import type { LakeProjection } from '../../lake/domain/protocol'

export interface RunnerJob {
  image: string
  stdin: Buffer
  memoryMiB: number
  cpus: number
  timeoutMs: number
  files: { path: string; name: string }[]
  output?: { path: string; maxBytes: number }
}

export type ProjectionTarget = Pick<RunnerJob, 'memoryMiB' | 'cpus' | 'timeoutMs'> & {
  output: NonNullable<RunnerJob['output']>
}

export interface LakeProjectionPort {
  project(view: LakeProjection, target: ProjectionTarget, signal: AbortSignal): Promise<Buffer>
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
