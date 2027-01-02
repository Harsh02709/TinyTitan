import type { Source } from './common'
import { CapacityError, defaultBlock, limit, memoryLimit, type Comparison, type Format } from './jobs'
import { roundTrip } from './roundtrip'

// A v1 archive can always fall back to a raw block. Reserve one tag and
// descriptor per block, plus the entry fields, names, header and footer.
function maxHarshSize(files: Source[], blockSize: number) {
  const encoder = new TextEncoder()
  let size = 8 + 17
  for (const { path, blob } of files) {
    size += 15 + encoder.encode(path).length + blob.size + 13 * Math.ceil(blob.size / blockSize)
  }
  return size
}

export async function bestArchive(files: Source[], temp?: FileSystemFileHandle, blockSize = defaultBlock) {
  const start = performance.now()
  limit(files.reduce((n, f) => n + f.blob.size, 0), !!temp)
  async function trial(format: Format, label: string) {
    try {
      return await roundTrip(files, 'ultra', format, temp, blockSize, label)
    } catch (error) {
      if (!(error instanceof CapacityError)) throw error
      return undefined
    }
  }

  let zip = await trial('zip', '1/2 · ZIP · ')
  const zipBytes = zip?.archive.size
  // Rewriting the OPFS handle invalidates its previous File. In memory,
  // retain both downloads only when their combined output fits the budget.
  if (temp || (zip && zip.archive.size + maxHarshSize(files, blockSize) > memoryLimit)) zip = undefined
  let harsh = await trial('harsh', '2/2 · .harsh · ')
  const harshBytes = harsh?.archive.size
  if (!harsh && zipBytes === undefined) {
    throw new CapacityError('Neither download fits 256 MiB. Use a folder destination or select fewer items.')
  }
  const comparison: Comparison = {
    winner: 'zip', zip: zipBytes, harsh: harshBytes, elapsedMs: 0,
  }
  if (harsh && (zipBytes === undefined || harsh.archive.size < zipBytes)) {
    comparison.winner = 'harsh'
    comparison.alternate = zip?.archive
    comparison.elapsedMs = performance.now() - start
    return { ...harsh, comparison }
  }
  if (!zip) {
    harsh = undefined
    zip = await roundTrip(files, 'ultra', 'zip', temp, blockSize, 'Preparing ZIP · ')
    if (zip.archive.size !== zipBytes) throw Error('Archive size changed. Select the files again.')
  }
  comparison.alternate = harsh?.archive
  comparison.elapsedMs = performance.now() - start
  return { ...zip, comparison }
}
