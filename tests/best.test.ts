import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { unzipSync } from 'fflate'
import { bestArchive } from '../web/best'
import { generate } from '../web/benchmark-data'
import { readHarsh } from '../web/harsh'
import { CapacityError, memoryLimit, type Reply } from '../web/jobs'
import { readZip, writeZip } from '../web/zip'

const originalFetch = globalThis.fetch
globalThis.fetch = async url => {
  assert.equal(url, './codec.wasm')
  return new Response(readFileSync('public/codec.wasm'))
}
const stages: string[] = []
const prior = Object.getOwnPropertyDescriptor(globalThis, 'self')
Object.defineProperty(globalThis, 'self', { configurable: true, value: {
  postMessage(m: Reply) {
    if (m.kind === 'progress') stages.push(m.stage)
  },
} })
after(() => {
  globalThis.fetch = originalFetch
  if (prior) Object.defineProperty(globalThis, 'self', prior)
  else Reflect.deleteProperty(globalThis, 'self')
})

const data = Buffer.concat([...generate('code', 250000)])
const file = (blob: Blob) => ({ blob, path:'a', dir:false })

test('Maximum compares verified archive bytes, prefers ZIP on ties and retains both downloads', async () => {
  // Prefixes of the same fixture cover both winners and an exact byte-count tie.
  for (const [size, winner] of [[500, 'harsh'], [1000, 'zip'], [2000, 'zip']] as const) {
    stages.length = 0
    const input = data.subarray(0, size)
    const { comparison, archive, stats } = await bestArchive([file(new Blob([input]))])
    assert.equal(comparison.winner, winner)
    assert.ok(comparison.zip && comparison.harsh && comparison.alternate)
    assert.equal(comparison.zip === comparison.harsh, size === 1000)
    assert.equal(archive.size, Math.min(comparison.zip, comparison.harsh))
    assert.equal(archive.size, stats.output)
    assert.equal(stats.input, size)
    assert.ok(comparison.elapsedMs >= stats.total)
    assert.ok(stages.includes('1/2 · ZIP · Verifying bytes'))
    assert.ok(stages.includes('2/2 · .harsh · Verifying bytes'))

    const zip = winner === 'zip' ? archive : comparison.alternate
    const harsh = winner === 'harsh' ? archive : comparison.alternate
    assert.equal(zip.size, comparison.zip)
    assert.equal(harsh.size, comparison.harsh)
    assert.deepEqual(Buffer.from(unzipSync(new Uint8Array(await zip.arrayBuffer())).a), input)
    const [entry] = await readHarsh(harsh)
    assert.equal(entry.path, 'a')
    const chunks = []
    for await (const bytes of entry.read()) chunks.push(bytes)
    assert.deepEqual(Buffer.concat(chunks), input)
  }
})

test('a size rejection may skip a format, a failed verification stops the comparison', async () => {
  const huge = { size:0xffffffff } as Blob
  await assert.rejects(writeZip([file(huge)], 'ultra', async () => {}, () => {}), CapacityError)
  await assert.rejects(readZip(huge), error => error instanceof Error && !(error instanceof CapacityError))
  await assert.rejects(bestArchive([file({ size:memoryLimit + 1 } as Blob)]), /256 MiB/)

  // Exercise the fallback without allocating an oversized archive.
  const blob = new Blob(['abc'])
  const slice = blob.slice.bind(blob)
  let calls = 0
  blob.slice = (start, end) => {
    if (calls++ === 0) throw new CapacityError('test size limit')
    return slice(start, end)
  }
  const { comparison } = await bestArchive([file(blob)])
  assert.equal(comparison.winner, 'harsh')
  assert.equal(comparison.zip, undefined)
  assert.equal(comparison.alternate, undefined)

  stages.length = 0
  blob.slice = (start, end) => stages.includes('2/2 · .harsh · Verifying bytes') ?
    new Blob(['abd']) : slice(start, end)
  await assert.rejects(bestArchive([file(blob)]), /Verification failed/)
  assert.ok(stages.includes('1/2 · ZIP · Verifying bytes'))
})
