// Made By Harsh Khatri (Harsh02709)
import { onBackup, type BackupJob } from './backup-worker'
import { onBenchmark, type BenchmarkJob } from './benchmark-worker'
import { checkName, crc32, type Source } from './common'
import { newTree, toFile, type Destination } from './disk'
import { limit, type Job, type Reply } from './jobs'
import { buffer, index, meter, roundTrip, send } from './roundtrip'

async function* slices(blob: Blob) {
  const block = 1 << 20
  for (let pos = 0; pos < blob.size; pos += block) {
    const piece = new Uint8Array(await blob.slice(pos, pos + block).arrayBuffer())
    if (piece.length !== Math.min(block, blob.size - pos)) throw Error('Could not read the entire file.')
    yield piece
  }
}

async function saveArchive(disk: Destination & { name: string }, archive: Blob) {
  checkName(disk.name)
  const progress = meter('Saving archive', archive.size)
  const tree = await newTree(disk)
  const saved = await toFile(await tree.file(disk.name), async write => {
    for await (const bytes of slices(archive)) {
      await write(bytes)
      progress(bytes.length)
    }
  })
  const verify = meter('Checking saved archive', archive.size)
  if (saved.size !== archive.size) throw Error('Incomplete output.')
  let offset = 0
  for await (const bytes of slices(saved)) {
    const original = new Uint8Array(await archive.slice(offset, offset + bytes.length).arrayBuffer())
    if (bytes.length !== original.length || bytes.some((b,i) => b !== original[i])) throw Error('Saved archive differs from verified data.')
    offset += bytes.length
    verify(bytes.length)
  }
}

async function run(job: Job): Promise<Reply> {
  const start = performance.now()
  if (job.kind === 'pack') {
    const { files, format, preset, disk } = job
    limit(files.reduce((n, f) => n + f.blob.size, 0), !!disk)
    const packed = await roundTrip(files, preset, format, disk?.temp)
    if (!disk) return { kind:'packed', ...packed }
    await saveArchive(disk, packed.archive)
    packed.stats.total = performance.now() - start
    return { kind:'saved', folder:disk.folder, stats:packed.stats }
  }

  meter('Reading directory', 0)
  const {entries, harsh} = await index(job.archive)
  if (job.kind === 'scan') {
    if (!entries.length) throw Error('This archive is empty. Choose another file.')
    return {
      kind: 'index', format: harsh ? 'harsh' : 'zip',
      entries: entries.map(({ path, size, dir, crc }) => ({ path, size, dir, crc }))
    }
  }
  const expected = new Map(job.selected.map(item => [item.path, item]))
  const chosen = entries.filter(e => expected.has(e.path))
  if (!chosen.length || chosen.length !== job.selected.length || chosen.some(e => {
    const old = expected.get(e.path)!
    return e.size !== old.size || e.crc !== old.crc || e.dir !== old.dir
  })) throw Error('The archive changed. Select it again.')
  const size = chosen.reduce((sum, e) => sum + e.size, 0)
  limit(size, !!job.disk)
  const progress = meter('Extracting and checking CRC', size)
  const files: Source[] = []
  // Check every selected payload before creating anything at the destination.
  // For a disk restore, a second bounded pass avoids staging a whole tree.
  for (const entry of chosen) {
    const out = job.disk ? null : buffer()
    for await (const chunk of entry.read()) {
      if (out) await out.write(chunk)
      progress(chunk.length)
    }
    if (out) files.push({ path:entry.path, dir:entry.dir, blob:out.finish() })
  }
  if (!job.disk) {
    const zip = job.zip ? (await roundTrip(files, 'store', 'zip')).archive : undefined
    return { kind:'restored', files:zip ? [] : files, zip }
  }
  const tree = await newTree(job.disk)
  const saving = meter('Writing and checking saved files', 2 * size)
  for (const entry of chosen) {
    if (entry.dir) {
      await tree.directory(entry.path)
      continue
    }
    const saved = await toFile(await tree.file(entry.path), async write => {
      for await (const chunk of entry.read()) {
        await write(chunk)
        saving(chunk.length)
      }
    })
    let crc = 0
    if (saved.size !== entry.size) throw Error('Incomplete output.')
    for await (const bytes of slices(saved)) {
      crc = crc32(bytes, crc)
      saving(bytes.length)
    }
    if (crc !== entry.crc) throw Error('Saved file failed its CRC-32 check.')
  }
  return { kind:'saved', folder:job.disk.folder }
}

self.onmessage = ({ data }: MessageEvent<Job | BenchmarkJob | BackupJob>) => {
  if (data.kind === 'backup') return void onBackup(data)
  if (data.kind === 'benchmark') return void onBenchmark(data)
  run(data).then(send).catch(error => {
    const message = error instanceof DOMException ? 'Could not read or write files. Check access, free space and browser storage.' :
      error instanceof Error ? error.message : 'Archive operation failed.'
    send({ kind:'error', message })
  })
}
