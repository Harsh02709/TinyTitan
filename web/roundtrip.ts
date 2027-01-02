import { readHarsh, writeHarsh } from './harsh'
import { readZip, writeZip } from './zip'
import { validatePaths, type Entry, type Preset, type Progress, type Source, type Sink } from './common'
import { limit, type Format, type Reply, type Stats } from './jobs'

import { toFile } from './disk'

export const send = (message: Reply) => self.postMessage(message)
const clock = () => performance.now()

export function meter(stage: string, total: number) {
  const start = clock()
  let bytes = 0, last = -Infinity
  function update(delta: number) {
    bytes += delta
    const now = clock()
    // A zero delta starts or resumes a stage, even immediately after another.
    if (delta && now - last < 75 && bytes !== total) return
    last = now
    send({ kind: 'progress', bytes, total, ms: now - start, stage })
  }
  update(0)
  return update
}

export async function index(archive: Blob) {
  const magic = new Uint8Array(await archive.slice(0, 6).arrayBuffer())
  const harsh = [72,65,82,83,72,26].every((byte,i) => magic[i] === byte)
  const entries = await (harsh ? readHarsh : readZip)(archive)
  validatePaths(entries)
  return { entries, harsh }
}

// A DEFLATE reader can emit thousands of small pieces. Read the source once
// per 1 MiB instead of paying for a separate Blob read for every piece.
const windowSize = 1 << 20

export async function compareSource(blob: Blob, chunks: AsyncIterable<Uint8Array>, progress: Progress) {
  let pos = 0, offset = 0, elapsed = 0
  let source: DataView | undefined
  for await (const chunk of chunks) {
    const start = clock()
    if (chunk.length > blob.size - pos) throw Error('Restored size mismatch.')
    const data = new DataView(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    let i = 0
    while (i < chunk.length) {
      if (!source) {
        const length = Math.min(windowSize, blob.size - pos)
        source = new DataView(await blob.slice(pos, pos + length).arrayBuffer())
        if (source.byteLength !== length) throw Error('Source length changed.')
        offset = 0
      }
      const count = Math.min(source.byteLength - offset, chunk.length - i)
      if (!equalRange(source, offset, data, i, count)) throw Error('Verification failed. The bytes differ from the source.')
      pos += count
      i += count
      offset += count
      if (offset === source.byteLength) source = undefined
    }
    elapsed += clock() - start
    progress(chunk.length)
  }
  if (pos !== blob.size) throw Error('Restored size mismatch.')
  return elapsed
}

// DataView accepts unaligned offsets. Compare four bytes at a time using
// the same byte order on both sides, then check the remaining 0–3 bytes.
function equalRange(a: DataView, x: number, b: DataView, y: number, length: number) {
  let i = 0
  for (; i + 4 <= length; i += 4) {
    if (a.getUint32(x + i, true) !== b.getUint32(y + i, true)) return false
  }
  for (; i < length; i++) if (a.getUint8(x + i) !== b.getUint8(y + i)) return false
  return true
}

async function verify(entries: Entry[], files: Source[], total: number, label: string) {
  const progress = meter(label + 'Verifying bytes', total)
  if (entries.length !== files.length) throw Error('The archive is missing entries.')
  let compare = 0
  for (const [i, entry] of entries.entries()) {
    const { path, dir, blob } = files[i]
    if (entry.path !== path || entry.dir !== dir || entry.size !== blob.size) throw Error('Archive metadata mismatch.')
    compare += await compareSource(blob, entry.read(), progress)
  }
  return compare
}

export function buffer() {
  let size = 0
  const parts: BlobPart[] = []
  return {
    async write(data: Uint8Array) {
      limit(size += data.length)
      parts.push(data.slice())
    },
    finish: () => new Blob(parts)
  }
}

export async function roundTrip(files: Source[], preset: Preset, format: Format, temp?: FileSystemFileHandle, blockSize?: number, label = ''): Promise<{stats: Stats; archive: Blob}> {
  const start = clock()
  const input = files.reduce((sum, f) => sum + f.blob.size, 0)
  limit(input, !!temp)
  const methods = new Set<string>()
  async function encode(write: Sink) {
    const progress = meter(label + 'Compressing', input)
    const chosen = (method: string) => methods.add(method)
    if (format === 'harsh') await writeHarsh(files, preset, write, progress, chosen, blockSize)
    else await writeZip(files, preset, write, progress, chosen, (kind, total) =>
      meter(label + (kind === 'ultra' ? 'Comparing ZIP levels for this file' : 'Computing Store CRC for this file'), total))
    meter(label + 'Finalizing archive', 0)
  }
  let archive: Blob
  if (temp) archive = await toFile(temp, encode)
  else {
    const out = buffer()
    await encode(out.write)
    archive = out.finish()
  }
  const packed = clock()
  const compare = await verify((await index(archive)).entries, files, input, label)
  const end = clock()
  const stats = { input, output: archive.size, total: end - start, pack: packed - start,
    unpack: end - packed - compare, compare, methods: [...methods] }
  return { stats, archive }
}
