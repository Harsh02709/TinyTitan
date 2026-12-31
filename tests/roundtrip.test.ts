import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compareSource } from '../web/roundtrip'

const windowSize = 1 << 20
const noop = () => {}
async function* chunks(...data: Uint8Array[]) { yield* data }

class TrackedBlob extends Blob {
  reads: [number, number][] = []
  slice(start = 0, end = this.size) {
    this.reads.push([start, end])
    return super.slice(start, end)
  }
}

test('batch small decoder pieces and split oversized ones at bounded source reads', async () => {
  const data = Uint8Array.from({ length: 3 * windowSize + 7 }, (_, i) => i * 31 + (i >>> 9))
  const blob = new TrackedBlob([data])
  async function* decoded() {
    let pos = 0
    for (; pos < windowSize; pos += 8191) yield data.subarray(pos, pos + 8191)
    yield data.subarray(pos)
  }
  let progress = 0
  await compareSource(blob, decoded(), n => { progress += n })
  assert.equal(progress, data.length)
  assert.deepEqual(blob.reads, [
    [0, windowSize], [windowSize, 2 * windowSize],
    [2 * windowSize, 3 * windowSize], [3 * windowSize, data.length],
  ])
})

test('check every byte of unaligned words, short tails and both sides of a read boundary', async () => {
  const data = new Uint8Array(windowSize + 7)
  const blob = new Blob([data])
  for (const i of [0, 1, 2, 3, 4, windowSize - 1, windowSize, data.length - 3, data.length - 2, data.length - 1]) {
    data[i] = 255
    const decoded = chunks(data.subarray(0, 1), data.subarray(1))
    await assert.rejects(compareSource(blob, decoded, noop), /Verification failed/)
    data[i] = 0
  }
})

test('require complete reads and consume the decoder through its final checksum', async () => {
  const data = Uint8Array.of(1, 2)
  const blob = new Blob([data])
  const empty = new TrackedBlob()
  await compareSource(empty, chunks(new Uint8Array()), noop)
  assert.deepEqual(empty.reads, [])
  await assert.rejects(compareSource(blob, chunks(data.subarray(0, 1)), noop), /size mismatch/)
  await assert.rejects(compareSource(blob, chunks(data, data), noop), /size mismatch/)
  async function* badChecksum() {
    yield data
    throw Error('Invalid CRC')
  }
  await assert.rejects(compareSource(blob, badChecksum(), noop), /Invalid CRC/)
  blob.slice = () => new Blob([data.subarray(0, 1)])
  await assert.rejects(compareSource(blob, chunks(data), noop), /Source length changed/)
})
