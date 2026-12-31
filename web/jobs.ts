import type { Entry, Preset, Source } from './common'

export type Info = Omit<Entry, 'read'>
export type Format = 'zip' | 'harsh'
export type Job =
  | { kind: 'pack' | 'bench'; files: Source[]; preset: Preset; format: Format }
  | { kind: 'scan'; archive: Blob }
  | { kind: 'unpack'; archive: Blob; paths: string[] }

export type Stats = {
  input: number; output: number; total: number
  pack: number; unpack: number; compare: number; methods: string[]
}
export type Reply =
  | { kind: 'error'; message: string }
  | { kind: 'progress'; stage: string; bytes: number; total: number; ms: number }
  | { kind: 'index'; entries: Info[]; format: Format }
  | { kind: 'packed'; archive: Blob; stats: Stats }
  | { kind: 'restored'; files: Source[] }
  | { kind: 'score'; stats: Stats }

export const memoryLimit = 256 * 1024 * 1024
export function limit(size: number) {
  if (size > memoryLimit) throw Error('This download exceeds the 256 MiB memory limit. Try smaller groups or fewer items.')
}
