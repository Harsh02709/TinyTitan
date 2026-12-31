// Made By Harsh Khatri (Harsh02709)
import { readHarsh, writeHarsh } from './harsh'
import { readZip, writeZip } from './zip'
import { validatePaths, type Entry, type Source } from './common'
import { limit, type Job, type Reply } from './jobs'

const send = (message: Reply) => self.postMessage(message)
const clock = () => performance.now()

function meter(stage: string, total: number) {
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

async function index(archive: Blob) {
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

function buffer() {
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

async function run(job: Job): Promise<Reply> {
  const start = clock()
  if (job.kind === 'scan' || job.kind === 'unpack') {
    meter('Reading directory', 0)
    const {entries, harsh} = await index(job.archive)
    if (job.kind === 'scan') return {
      kind: 'index', format: harsh ? 'harsh' : 'zip',
      entries: entries.map(({ path, size, dir, crc }) => ({ path, size, dir, crc }))
    }
    const paths = new Set(job.paths)
    const chosen = entries.filter(e => paths.has(e.path))
    if (chosen.length !== paths.size) throw Error('The archive changed. Select it again.')
    const size = chosen.reduce((sum, e) => sum + e.size, 0)
    limit(size)
    const progress = meter('Extracting and checking CRC', size)
    const files: Source[] = []
    for (const e of chosen) {
      const out = buffer()
      for await (const chunk of e.read()) {
        await out.write(chunk)
        progress(chunk.length)
      }
      files.push({ path: e.path, dir: e.dir, blob: out.finish() })
    }
    return { kind: 'restored', files }
  }

  const { files, preset } = job
  const input = files.reduce((sum, f) => sum + f.blob.size, 0)
  limit(input)
  const out = buffer()
  const methods = new Set<string>()
  await (job.format === 'harsh' ? writeHarsh : writeZip)(files, preset, out.write, meter('Compressing', input), m => methods.add(m))
  meter('Writing archive', 0)
  const archive = out.finish()
  const packed = clock()
  const compare = await verify((await index(archive)).entries, files, input)
  const end = clock()
  const stats = { input, output: archive.size, total: end - start, pack: packed - start,
    unpack: end - packed - compare, compare, methods: [...methods] }
  return job.kind === 'bench' ? { kind: 'score', stats } : { kind: 'packed', archive, stats }
}

self.onmessage = ({ data }: MessageEvent<Job>) => {
  run(data).then(send).catch(error => {
    send({ kind: 'error', message: error instanceof Error ? error.message : 'Archive operation failed.' })
  })
}
