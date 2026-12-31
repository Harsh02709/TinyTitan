import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { after, test } from 'node:test'
import { crc32 } from 'node:zlib'
import type { Preset, Source } from '../web/common'
import { readHarsh, writeHarsh } from '../web/harsh'

const native = resolve(process.env.TINYTITAN || 'build/tinytitan')
const golden = Buffer.from(readFileSync('tests/golden.hex', 'utf8').trim(), 'hex')
const originalFetch = globalThis.fetch
let fetches = 0
globalThis.fetch = async url => {
  assert.equal(url, './codec.wasm')
  fetches++
  return new Response(readFileSync('public/codec.wasm'))
}
after(() => { globalThis.fetch = originalFetch })

function source(path: string, data: Buffer | string = '', dir = false): Source {
  return { path, blob: new Blob([data]), dir }
}

async function pack(files: Source[], preset: Preset = 'balanced') {
  const parts: Uint8Array[] = []
  let done = 0
  await writeHarsh(files, preset, async data => { parts.push(data) }, bytes => { done += bytes })
  assert.equal(done, files.reduce((sum, f) => sum + f.blob.size, 0))
  return Buffer.concat(parts)
}

async function unpack(data: Buffer) {
  const entries = await readHarsh(new Blob([data]))
  return Promise.all(entries.map(async entry => {
    const parts: Uint8Array[] = []
    for await (const bytes of entry.read()) parts.push(bytes)
    const output = Buffer.concat(parts)
    assert.equal(entry.size, output.length)
    return { path: entry.path, dir: entry.dir, output }
  }))
}

test('read the golden archive and reproduce every byte', async () => {
  assert.deepEqual(await unpack(golden), [{ path: 'a.txt', dir: false, output: Buffer.from('abc') }])
  assert.deepEqual(await pack([source('a.txt', 'abc')]), golden)
  assert.deepEqual(await unpack(await pack([])), [])
  assert.equal(fetches, 1)
})

const block = 1 << 20
const random = Buffer.alloc(block + 1)
let state = 477
for (let i = 0; i < random.length; i++) {
  state ^= state << 13
  state ^= state >>> 17
  state ^= state << 5
  random[i] = state & 255
}

const files = [
  source('tree', '', true),
  source('tree/.bin', Buffer.from([255])),
  source('tree/a.b.c', Buffer.from(Array.from({ length: 256 }, (_, i) => i))),
  source('tree/empty'),
  source('tree/folder', '', true),
  source('tree/game.log', Buffer.from('start\n'.repeat(500))),
  source('tree/other', '', true),
  source('tree/other/game.log', Buffer.alloc(block - 1)),
  source('tree/random', random),
  source('tree/runs', Buffer.alloc(block, 17)),
  source('tree/खेल 🧩', Buffer.from('level:0 xyz\n'.repeat(100000))),
]

for (const preset of ['fast', 'balanced', 'maximum', 'ultra', 'auto', 'store'] as const) {
  test('WebAssembly and native .harsh interoperability, ' + preset, async t => {
    const cwd = mkdtempSync(join(tmpdir(), 'tinytitan-'))
    t.after(() => rmSync(cwd, { recursive: true, force: true }))
    const cli = (...args: string[]) => execFileSync(native, args, { cwd, timeout: 30_000 })
    const expected = []
    for (const file of files) {
      const data = Buffer.from(await file.blob.slice().arrayBuffer())
      expected.push({ path: file.path, dir: file.dir, output: data })
      if (file.dir) mkdirSync(join(cwd, file.path))
      else writeFileSync(join(cwd, file.path), data)
    }
    const packed = await pack(files, preset)
    writeFileSync(join(cwd, 'web.harsh'), packed)
    cli('test', 'web.harsh')
    cli('extract', 'web.harsh', 'restored')
    for (const { path, dir, output } of expected) {
      const restored = join(cwd, 'restored', path)
      if (dir) assert.ok(statSync(restored).isDirectory())
      else assert.deepEqual(readFileSync(restored), output)
    }

    // Store forces raw blocks in the web writer. The CLI chooses raw blocks
    // automatically and offers the other five effort settings.
    if (preset === 'store') {
      assert.deepEqual(await unpack(packed), expected)
    } else {
      cli('compress', '--preset', preset === 'auto' ? 'automatic' : preset, 'native.harsh', 'tree')
      const other = readFileSync(join(cwd, 'native.harsh'))
      assert.deepEqual(await unpack(other), expected)
      assert.deepEqual(other, packed)
    }
  })
}

test('reject a bit flip at every byte and every truncated golden prefix', async () => {
  for (let i = 0; i < golden.length; i++) {
    await assert.rejects(unpack(golden.subarray(0, i)))
    const changed = Buffer.from(golden)
    changed[i] ^= 1
    await assert.rejects(unpack(changed))
  }
  await assert.rejects(unpack(Buffer.concat([golden, Buffer.alloc(1)])))
})

test('validate paths, sizes and payload checksums even with a correct metadata CRC', async () => {
  async function reject(change: (data: Buffer) => void, reason: RegExp) {
    const data = Buffer.from(golden)
    change(data)
    const metadata = Buffer.concat([data.subarray(8, 36), data.subarray(40, 44)])
    data.writeUInt32LE(crc32(metadata), 49)
    await assert.rejects(unpack(data), reason)
  }
  await reject(data => data.write('../xx', 11), /Unsafe/)
  await reject(data => data.fill(0xff, 11, 16), /UTF-8/)
  await reject(data => data.writeBigUInt64LE(2n ** 64n - 1n, 16), /16 GiB/)
  await reject(data => data.writeUInt32LE(0, 24), /Damaged/)
  await reject(data => data.writeUInt32LE(5, 28), /Damaged/)
  await reject(data => data.writeUInt32LE(0, 32), /block CRC/)
  await reject(data => data.writeUInt32LE(0, 40), /file CRC/)
  await reject(data => data.writeUInt8(99, 36), /block data/)
})

test('bound the file size before reading and stop after a write failure', async () => {
  const large = { path: 'large', dir: false, blob: { size: 2 ** 34 + 1 } as Blob }
  await assert.rejects(pack([large]), /16 GiB/)
  let writes = 0
  await assert.rejects(writeHarsh([source('a', random)], 'balanced', async () => {
    if (++writes === 4) throw Error('full')
  }, () => {}), /full/)
  assert.equal(writes, 4)
})

test('batch tiny independent blocks across index pages without losing boundaries or bytes', async () => {
  const parts = Array.from({ length: 4097 }, (_, i) => Buffer.alloc(i === 4095 ? 65536 : 17, i & 255))
  parts.push(Buffer.of(255))
  const raw = Buffer.concat(parts)
  const entry = Buffer.from(golden.subarray(8, 24))
  entry.writeBigUInt64LE(BigInt(raw.length), 8)
  const data = [golden.subarray(0, 8), entry]
  let metadata = crc32(entry)
  for (const part of parts) {
    const descriptor = Buffer.alloc(12)
    descriptor.writeUInt32LE(part.length)
    descriptor.writeUInt32LE(part.length + 1, 4)
    descriptor.writeUInt32LE(crc32(part), 8)
    data.push(descriptor, Buffer.from([0]), part)
    metadata = crc32(descriptor, metadata)
  }
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32LE(crc32(raw))
  data.push(checksum)
  const body = Buffer.concat(data)
  const footer = Buffer.from(golden.subarray(44))
  footer.writeUInt32LE(crc32(checksum, metadata), 5)
  footer.writeBigUInt64LE(BigInt(body.length), 9)
  const [file] = await readHarsh(new Blob([body, footer]))
  const restored: Uint8Array[] = []
  for await (const bytes of file.read()) restored.push(bytes)
  assert.equal(restored.length, 4)
  assert.deepEqual(Buffer.concat(restored), raw)

  body[body.length - 5] ^= 1
  await assert.rejects(unpack(Buffer.concat([body, footer])), /block CRC/)
})

test('advanced block sizes decode in the native reader and preserve the v1 default', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'tinytitan-block-'))
  t.after(() => rmSync(cwd, { recursive:true, force:true }))
  const file = source('x', random)
  for (const size of [65536, 262144, 1048576]) {
    const parts: Uint8Array[] = []
    await writeHarsh([file], 'balanced', async b => { parts.push(b) }, () => {}, undefined, size)
    const archive = Buffer.concat(parts)
    assert.equal(archive.readUInt32LE(20), size)
    assert.deepEqual((await unpack(archive))[0].output, random)
    if (size === 1048576) assert.deepEqual(archive, await pack([file]))
    const output = String(size)
    writeFileSync(join(cwd, 'blocks.harsh'), archive)
    execFileSync(native, ['extract', 'blocks.harsh', output], { cwd })
    assert.deepEqual(readFileSync(join(cwd, output, 'x')), random)
  }
  for (const bad of [0, 32768, 65537, 1 << 21, Infinity, NaN]) {
    await assert.rejects(writeHarsh([file], 'store', async () => assert.fail('wrote an invalid archive'),
      () => {}, undefined, bad), /block size/)
  }
})
