import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generate } from '../web/benchmark-data'
import type { Reply } from '../web/jobs'
import { roundTrip } from '../web/roundtrip'
import { writeZip } from '../web/zip'

const chunk = 256 * 1024
const file = (path: string, blob: Blob) => ({ path, blob, dir: false })
const random = file('a', new Blob([...generate('random', 500_000)]))
const zeros = file('b', new Blob([new Uint8Array(2 * chunk + 1)]))

test('track Ultra trials and every Store prepass separately from written bytes', async () => {
  for (const preset of ['ultra', 'fast', 'auto', 'store', 'balanced', 'maximum'] as const) {
    const stages: (string | number)[] = []
    const written: number[] = []
    await writeZip([random], preset, async () => {}, n => written.push(n), undefined, (kind, total) => {
      assert.equal(total, random.blob.size)
      stages.push(kind)
      return n => stages.push(n)
    })
    const parts = [chunk, random.blob.size - chunk]
    const stored = preset !== 'balanced' && preset !== 'maximum'
    assert.deepEqual(stages, [
      ...(preset === 'ultra' ? ['ultra', ...parts] : []),
      ...(stored ? ['store', ...parts] : []),
    ])
    assert.deepEqual(written, stored ? [0, ...parts] : parts)
  }
})

test('resume at the previous archive offset, throttle chunks and skip tiny-file stages', async t => {
  // Hold time still to exercise immediate stage switches within one update interval.
  t.mock.method(performance, 'now', () => 10)
  const updates: [string, number, number][] = []
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'self')
  Object.defineProperty(globalThis, 'self', { configurable: true, value: {
    postMessage(m: Reply) {
      if (m.kind === 'progress') updates.push([m.stage, m.bytes, m.total])
    },
  } })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'self', prior)
    else Reflect.deleteProperty(globalThis, 'self')
  })
  const tiny = file('c', new Blob(['x']))
  const first = zeros.blob.size, second = random.blob.size
  const total = first + second + 1
  const { stats } = await roundTrip([zeros, random, tiny], 'ultra', 'zip')
  assert.equal(stats.input, total)
  const select = 'Comparing ZIP levels for this file'
  const store = 'Computing Store CRC for this file'
  assert.deepEqual(updates, [
    ['Compressing', 0, total],
    [select, 0, first], [select, first, first],
    ['Compressing', 0, total],
    [select, 0, second], [select, second, second],
    [store, 0, second], [store, second, second],
    ['Compressing', first, total], ['Compressing', total, total],
    ['Finalizing archive', 0, 0],
    ['Verifying bytes', 0, total], ['Verifying bytes', total, total],
  ])
})
