import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { dimensions } from '../web/photos'
import { prepareCopies, typeSummary } from '../web/copies'
import type { Request, Response } from '../web/optimize'

// Synthetic headers exercise the checks made before handing a file to a decoder.
function png(width: number, height: number, chunk?: string) {
  const data = Buffer.alloc(chunk ? 57 : 45)
  data.write('89504e470d0a1a0a0000000d49484452', 'hex')
  data.writeUInt32BE(width, 16)
  data.writeUInt32BE(height, 20)
  if (chunk) data.write(chunk, 37)
  data.write('IEND', data.length - 8)
  return data
}

test('PNG bounds the canvas and skips animation, embedded orientation and trailing data', () => {
  assert.deepEqual(dimensions(png(8192,2048), 'png'), [8192,2048])
  for (const data of [
    png(8193,1), png(1,8193), png(8192,2049), png(0,1), png(1,0), png(2,2,'acTL'),
    png(2,2).subarray(0,44), Buffer.concat([png(2,2), Buffer.of(0)])
  ]) assert.equal(dimensions(data, 'png'), undefined)
  const exif = png(40,60,'eXIf')
  assert.deepEqual(dimensions(exif, 'png'), [40,60])
  assert.equal(dimensions(exif, 'png', true), undefined)
})

test('JPEG accepts progressive frames but rejects MPF, duplicate frames and bad lengths', () => {
  const frame = 'ffc2000b080010002001011100'
  const jpeg = (extra = '') => Buffer.from('ffd8' + extra + frame + 'ffda0008010100003f0000ffd9', 'hex')
  assert.deepEqual(dimensions(jpeg(), 'jpeg'), [32,16])
  assert.equal(dimensions(jpeg('ffe1000600000000'), 'jpeg', true), undefined)
  for (const extra of ['ffe200064d504600', frame, 'ffe00001', 'ffe0ffff']) {
    assert.equal(dimensions(jpeg(extra), 'jpeg'), undefined)
  }
  assert.equal(dimensions(jpeg().subarray(0,-1), 'jpeg'), undefined)
})

test('WebP reads all three size layouts and rejects animation or invalid RIFF sizes', () => {
  const data = Buffer.alloc(38)
  data.write('RIFF')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WEBPVP8 ', 8)
  data.writeUInt32LE(10, 16)
  data.writeUInt16LE(320, 26)
  data.writeUInt16LE(240, 28)
  assert.deepEqual(dimensions(data,'webp'), [320,240])
  data.write('VP8L', 12)
  data.writeUInt32LE(319 | (239 << 14), 21)
  assert.deepEqual(dimensions(data,'webp'), [320,240])
  data.write('VP8X', 12)
  data.writeUIntLE(319,24,3)
  data.writeUIntLE(239,27,3)
  assert.deepEqual(dimensions(data,'webp'), [320,240])
  data[20] = 2
  assert.equal(dimensions(data,'webp'), undefined)
  data[20] = 0
  data.write('ANIM', 30)
  assert.equal(dimensions(data,'webp'), undefined)
  data.write('EXIF', 30)
  assert.equal(dimensions(data,'webp',true), undefined)
  assert.equal(dimensions(data.subarray(0,-1),'webp'), undefined)
})

function mockWorker(t: TestContext, send: (data: Request, worker: Worker) => void) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'Worker')
  let stopped = 0
  class LocalWorker {
    postMessage(data: Request) { send(data, this as unknown as Worker) }
    terminate() { stopped++ }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable:true, value:LocalWorker })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'Worker', old)
    else Reflect.deleteProperty(globalThis, 'Worker')
  })
  return () => stopped
}

const file = (path:string) => ({ path, dir:false, blob:new Blob(['original']) })

test('copy review keeps originals on errors, size ties, name conflicts and unsupported inputs', async t => {
  const inputs = [
    'one.PNG', 'ONE.webp', 'two.png', 'Two.WEBP/file', 'old.ppt',
    'error.jpg', 'good.PNG', 'same.jpeg', 'long'.repeat(62) + 'xxx.png'
  ].map(file)
  assert.equal(typeSummary(inputs).candidates, 7)
  const before = inputs.map(f => ({ ...f }))
  const stopped = mockWorker(t, ({file,kind,quality}, worker) => {
    assert.equal(quality, .7)
    if (file === inputs[5].blob) return worker.onerror!({preventDefault() {}} as ErrorEvent)
    const blob = kind === 'png' ? new Blob(['copy']) : file
    const data: Response = { kind:'candidate', blob, extension:kind === 'png' ? 'webp' : undefined }
    worker.onmessage!({ data } as MessageEvent)
  })
  const review = await prepareCopies(inputs, .7, new AbortController().signal, () => {})
  assert.equal(stopped(), 2)
  assert.deepEqual(review.changes, [6])
  assert.equal(review.skipped, 6)
  assert.equal(review.files[6].path, 'good.webp')
  assert.equal(await review.files[6].blob.text(), 'copy')
  assert.deepEqual(inputs, before)
  for (const [i,input] of inputs.entries()) {
    assert.equal(await input.blob.text(), 'original')
    if (i !== 6) assert.equal(review.files[i], input)
  }
})

test('cancelling a pending conversion stops the worker and prevents a partial review', async t => {
  const controller = new AbortController()
  const stopped = mockWorker(t, () => controller.abort())
  await assert.rejects(prepareCopies([file('a.png')], .8, controller.signal, () => {}), { name:'AbortError' })
  assert.equal(stopped(), 1)
})

test('the selection reports copy limits without sending oversized files to the worker', async () => {
  const over = (path:string, limit:number) => ({
    path, dir:false, blob:{size:(limit << 20) + 1} as Blob,
  })
  const files = [over('a.mov',64),over('b.jpg',24),over('c.pdf',16)]
  const {candidates,warning} = typeSummary(files)
  assert.equal(candidates,0)
  for (const size of [64,24,16]) assert.ok(warning.includes(size + ' MiB'))
  const review = await prepareCopies(files,.8,new AbortController().signal,() => assert.fail())
  assert.deepEqual(review.files, files)
  assert.deepEqual(review.changes, [])
})
