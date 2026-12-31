import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { crc32, gunzipSync } from 'node:zlib'
import { generate } from '../web/benchmark-data'
import { datasets, exportReport, formatChange, median, sizes, speed, type Dataset } from '../web/benchmark-model'

test('v1 sample streams keep stable bytes across page boundaries', () => {
  const fixture = {
    logs: 0x7a028a29, text: 0xe6e448ae, code: 0x68e7774d, records: 0x15e437a2,
    random: 0x3daa09c2, gzip: 0xa8083934, zeros: 0x389c07b1,
  }
  for (const key of Object.keys(datasets) as Dataset[]) {
    const parts = [...generate(key, 500_000)]
    assert.deepEqual(parts.map(p => p.length), [250_000, 250_000])
    const joined = Buffer.concat(parts)
    assert.equal(crc32(joined), fixture[key])
    assert.deepEqual(joined, Buffer.concat([...generate(key, 500_000)]))
    if (key === 'gzip') assert.equal(gunzipSync(joined).length, 640_000)
  }
  assert.throws(() => [...generate('gzip', 100)], /size/)
})

test('all advertised decimal sizes can be generated incrementally', () => {
  assert.deepEqual(sizes, [10_000_000, 100_000_000, 1_000_000_000])
  for (const size of sizes) {
    let bytes = 0
    for (const chunk of generate('zeros', size)) {
      assert.ok(chunk.length <= 250_000)
      bytes += chunk.length
    }
    assert.equal(bytes, size)
  }
})

test('median, empty input and sanitized report fields', () => {
  assert.equal(median([5, 2, 7]), 5)
  assert.equal(speed(10_000_000, 250), 40)
  assert.equal(speed(0, 1), null)
  assert.equal(speed(1, 0), null)
  const results = [5, 2, 7].map(pack => {
    const stats = { input: 0, output: 100, total: pack, pack, unpack: 0, compare: 0, methods: ['Store'] }
    return { zip: stats, harsh: stats }
  })
  const report = {
    dataset: 'file', size: 0, preset: 'balanced', rounds: 3, prepare: 0, elapsed: 20,
    storage: 'memory', results, name: 'private.tif', file: { path: 'private.tif' },
  } as const
  const data = exportReport(report)
  assert.equal(data.median.zip.compressionMs, 5)
  assert.equal(data.median.harsh.savedPercent, null)
  assert.equal(data.median.harsh.savedBytes, -100)
  assert.equal(data.generator, null)
  assert.doesNotMatch(JSON.stringify(data), /private|NaN|Infinity/)
})

test('displayed savings distinguish near-total compression and tiny changes', () => {
  assert.equal(formatChange(99.99781), '>99.99%')
  assert.equal(formatChange(-0.0001), '<0.01%')
  assert.equal(formatChange(-125), '125.00%')
  assert.equal(formatChange(0), '0.00%')
})
