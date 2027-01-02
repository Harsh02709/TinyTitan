import type { Entry, Preset, Source } from './common'
import type { Destination } from './disk'

export type Info = Omit<Entry, 'read'>
export type Format = 'zip' | 'harsh'
export const blockSizes = [64 << 10, 256 << 10, 1 << 20]
export const defaultBlock = blockSizes[2]

export type Job =
  | { kind: 'pack'; files: Source[]; preset: Preset; format: Format; blockSize?: number;
      disk?: Destination & { name: string; temp: FileSystemFileHandle } }
  | { kind: 'scan'; archive: Blob }
  | { kind: 'volumes'; files: Source[] }
  | { kind: 'unpack'; archive: Blob; selected: Info[]; disk?: Destination; zip?: boolean; checkOnly?: boolean }

export type Stats = {
  input: number; output: number; total: number
  pack: number; unpack: number; compare: number; methods: string[]
}
// Only completed round trips have a byte count. The alternate download
// is optional because large jobs reuse their temporary storage.
export type Comparison = {
  winner: Format
  zip?: number
  harsh?: number
  alternate?: Blob
  elapsedMs: number
}
export type Packed = { archive: Blob; stats: Stats; comparison?: Comparison }
export type Reply =
  | { kind: 'error'; message: string }
  | { kind: 'progress'; stage: string; bytes: number; total: number; ms: number }
  | { kind: 'index'; entries: Info[]; format: Format; joined?: { archive: File; count: number } }
  | ({ kind: 'packed' } & Packed)
  | { kind: 'checked'; count: number; size: number }
  | { kind: 'restored'; files: Source[]; zip?: Blob }
  | { kind: 'saved'; folder: string; stats?: Stats; comparison?: Comparison }

export const memoryLimit = 256 * 1024 * 1024
export const diskLimit = 4 * 1024 ** 3
export const backupEntryLimit = 4096
export const volumePartLimit = 4096
// A comparison may skip a candidate that does not fit. All other errors,
// particularly checksum, I/O and source comparison failures, must propagate.
export class CapacityError extends Error {}

export function limit(size: number, disk = false) {
  if (!Number.isSafeInteger(size) || size < 0) throw Error('Unsupported job size.')
  if (size > (disk ? diskLimit : memoryLimit)) {
    throw new CapacityError(disk ? 'Disk jobs support up to 4 GiB. Select fewer items.' :
      'This download exceeds 256 MiB. Use a folder destination if available or select fewer items.')
  }
}
