// Made By Harsh Khatri (Harsh02709)
import { onBackup, type BackupJob } from './backup-worker'
import { onBenchmark, type BenchmarkJob } from './benchmark-worker'
import { bestArchive } from './best'
import { checkName, crc32, type Source } from './common'
import { newTree, toFile } from './disk'
import { limit, type Job, type Packed, type Reply } from './jobs'
import { readHarsh } from './harsh'
import { readVolumes } from './volumes'
import { buffer, index, meter, roundTrip, send } from './roundtrip'
import { saveFiles, slices } from './save'

async function run(job: Job): Promise<Reply> {
  const start = performance.now()
  if (job.kind === 'pack') {
    const { files, format, preset, disk } = job
    limit(files.reduce((n, f) => n + f.blob.size, 0), !!disk)
    const packed: Packed = preset === 'maximum'
      ? await bestArchive(files, disk?.temp, job.blockSize)
      : await roundTrip(files, preset, format, disk?.temp, job.blockSize)
    if (!disk) return { kind:'packed', ...packed }
    const { comparison } = packed
    const path = comparison ? disk.name.replace(/\.(zip|harsh)$/i, '.' + comparison.winner) : disk.name
    checkName(path)
    await saveFiles(disk, [{path, dir:false, blob:packed.archive}])
    if (comparison) comparison.elapsedMs = performance.now() - start
    else packed.stats.total = performance.now() - start
    return { kind:'saved', folder:disk.folder, stats:packed.stats, comparison }
  }

  if (job.kind === 'scan' || job.kind === 'volumes') {
    // The set must contain a v1 archive. Individual payloads still need
    // integrity checks when the user verifies or extracts a selection.
    let entries, harsh, joined
    if (job.kind === 'volumes') {
      joined = await readVolumes(job.files, size => meter('Checking part checksums', size))
      meter('Reading directory', 0)
      entries = await readHarsh(joined.archive)
      harsh = true
    } else {
      meter('Reading directory', 0)
      const listing = await index(job.archive)
      entries = listing.entries
      harsh = listing.harsh
    }
    if (!entries.length) throw Error('This archive is empty. Choose another file.')
    return {
      kind: 'index', format: harsh ? 'harsh' : 'zip', joined,
      entries: entries.map(({ path, size, dir, crc }) => ({ path, size, dir, crc }))
    }
  }
  meter('Reading directory', 0)
  const {entries} = await index(job.archive)
  const expected = new Map(job.selected.map(item => [item.path, item]))
  const chosen = entries.filter(e => expected.has(e.path))
  if (!chosen.length || chosen.length !== job.selected.length || chosen.some(e => {
    const old = expected.get(e.path)!
    return e.size !== old.size || e.crc !== old.crc || e.dir !== old.dir
  })) throw Error('The archive changed. Select it again.')
  const size = chosen.reduce((sum, e) => sum + e.size, 0)
  const checkOnly = !!job.checkOnly
  limit(size, !!job.disk || checkOnly)
  const progress = meter(checkOnly ? 'Checking integrity' : 'Extracting and checking CRC', size)
  const files: Source[] = []
  // Check every selected payload before creating anything at the destination.
  // For a disk restore, a second bounded pass avoids staging a whole tree.
  for (const entry of chosen) {
    const out = job.disk || checkOnly ? null : buffer()
    for await (const chunk of entry.read()) {
      if (out) await out.write(chunk)
      progress(chunk.length)
    }
    if (out) files.push({ path:entry.path, dir:entry.dir, blob:out.finish() })
  }
  if (checkOnly) return { kind:'checked', count:chosen.length, size }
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
