import { readHarsh, writeHarsh } from './harsh'
import { readZip, writeZip } from './zip'
import { validatePaths, type Entry, type Preset, type Source, type Sink } from './common'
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
    if (now - last < 75 && bytes !== total) return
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

async function verify(entries: Entry[], files: Source[], total: number) {
  const progress = meter('Verifying bytes', total)
  if (entries.length !== files.length) throw Error('The archive is missing entries.')
  let compare = 0
  for (const [i, entry] of entries.entries()) {
    const { path, dir, blob } = files[i]
    if (entry.path !== path || entry.dir !== dir || entry.size !== blob.size) throw Error('Archive metadata mismatch.')
    let pos = 0
    for await (const chunk of entry.read()) {
      const t = clock()
      const raw = new Uint8Array(await blob.slice(pos, pos + chunk.length).arrayBuffer())
      if (raw.length !== chunk.length) throw Error('Source length changed.')
      for (let j = 0; j < raw.length; j++) {
        if (raw[j] !== chunk[j]) throw Error('Verification failed. The archive differs from the source.')
      }
      pos += raw.length
      compare += clock() - t
      progress(raw.length)
    }
    if (pos !== blob.size) throw Error('Restored size mismatch.')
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

export async function roundTrip(files: Source[], preset: Preset, format: Format, temp?: FileSystemFileHandle): Promise<{stats: Stats; archive: Blob}> {
  const start = clock()
  const input = files.reduce((sum, f) => sum + f.blob.size, 0)
  limit(input, !!temp)
  const methods = new Set<string>()
  async function encode(write: Sink) {
    await (format === 'harsh' ? writeHarsh : writeZip)(files, preset, write, meter('Compressing', input), m => methods.add(m))
    meter('Finalizing archive', 0)
  }
  let archive: Blob
  if (temp) archive = await toFile(temp, encode)
  else {
    const out = buffer()
    await encode(out.write)
    archive = out.finish()
  }
  const packed = clock()
  const compare = await verify((await index(archive)).entries, files, input)
  const end = clock()
  const stats = { input, output: archive.size, total: end - start, pack: packed - start,
    unpack: end - packed - compare, compare, methods: [...methods] }
  return { stats, archive }
}
