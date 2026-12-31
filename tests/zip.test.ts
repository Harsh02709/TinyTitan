import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import type { Preset, Source } from '../web/common'
import { readZip, writeZip } from '../web/zip'

const text = Buffer.from('नमस्ते TinyTitan 🧩\n'.repeat(30_000))
const binary = Buffer.alloc(768 * 1024 + 1)
let seed = 0x7345
for (let i = 0; i < binary.length; i++) {
  seed ^= seed << 13
  seed ^= seed >>> 17
  seed ^= seed << 5
  binary[i] = seed & 255
}

function source(path: string, content: Buffer | string = '', dir = false): Source {
  return { path, dir, blob: new Blob([content]) }
}

const fixtures = [
  source('root', '', true), source('root/खाली', '', true),
  source('root/पाठ 🧩.log', text), source('root/empty'),
  source('.hidden', 'X'), source('root/empty.bin', binary),
  source('other/empty.bin', Buffer.from(Array.from({ length: 256 }, (_, i) => i))),
]

async function pack(files: Source[], preset: Preset = 'balanced') {
  const parts: Uint8Array[] = []
  let progress = 0
  await writeZip(files, preset, async data => { parts.push(data) }, n => { progress += n })
  assert.equal(progress, files.reduce((total, file) => total + file.blob.size, 0))
  return Buffer.concat(parts)
}

async function unpack(archive: Buffer) {
  const files = new Map<string, Buffer>()
  for (const entry of await readZip(new Blob([archive]))) {
    const chunks: Uint8Array[] = []
    for await (const chunk of entry.read()) chunks.push(chunk)
    const data = Buffer.concat(chunks)
    assert.equal(data.length, entry.size)
    files.set(entry.path + (entry.dir ? '/' : ''), data)
  }
  return files
}

for (const preset of ['store', 'fast', 'balanced', 'maximum', 'ultra', 'auto'] as const) {
  test('ZIP ' + preset + ' restores every byte and opens in Python', async () => {
    const archive = await pack(fixtures, preset)
    const files = await unpack(archive)
    assert.equal(files.size, fixtures.length)
    for (const file of fixtures) {
      const expected = Buffer.from(await file.blob.arrayBuffer())
      assert.deepEqual(files.get(file.path + (file.dir ? '/' : '')), expected)
    }
    const restored = execFileSync('python3', ['-c', `
from io import BytesIO
from zipfile import ZipFile
import sys
with ZipFile(BytesIO(sys.stdin.buffer.read())) as z:
    assert z.testzip() is None and len(z.infolist()) == 7
    assert z.getinfo("root/खाली/").is_dir()
    assert z.read(".hidden") == b"X"
    assert z.read("root/empty") == b""
    assert z.read("other/empty.bin") == bytes(range(256))
    sys.stdout.buffer.write(z.read("root/पाठ 🧩.log") + z.read("root/empty.bin"))
`], { input: archive, maxBuffer: text.length + binary.length + 1 })
    assert.deepEqual(restored, Buffer.concat([text, binary]))
  })
}

function pythonZip(script: string, streaming = false) {
  return execFileSync('python3', ['-c', `
from io import BytesIO
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_BZIP2, ZipInfo
import sys
out = ${streaming ? 'sys.stdout.buffer' : 'BytesIO()'}
with ZipFile(out, 'w') as z:
    ${script}
if isinstance(out, BytesIO):
    sys.stdout.buffer.write(out.getvalue())
`])
}

for (const streaming of [true, false]) {
  test('read Python ZIP ' + (streaming ? 'with descriptors' : 'with local sizes'), async () => {
    const archive = pythonZip(`
    z.comment = b"test"
    z.writestr("dir/", b"", ZIP_DEFLATED)
    z.writestr("dir/खेल", b"A" * 1000000, ZIP_DEFLATED)
    z.writestr(".data", bytes(range(256)))
`, streaming)
    const files = await unpack(archive)
    assert.equal(files.size, 3)
    assert.deepEqual(files.get('dir/'), Buffer.alloc(0))
    assert.deepEqual(files.get('dir/खेल'), Buffer.alloc(1_000_000, 65))
    assert.deepEqual(files.get('.data'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)))
  })
}

test('accept a legal descriptor without a signature', async () => {
  const zip = await pack([source('x', 'hello')])
  const start = zip.readUInt32LE(zip.length - 6)
  const shorter = Buffer.concat([zip.subarray(0, start - 16), zip.subarray(start - 12)])
  shorter.writeUInt32LE(start - 4, shorter.length - 6)
  assert.equal((await unpack(shorter)).get('x')?.toString(), 'hello')
})

test('reject broken CRC, local name, truncation, offsets, descriptors and forged expansion', async () => {
  const zip = await pack([source('x', 'hello')], 'store')
  const central = zip.readUInt32LE(zip.length - 6)
  for (const offset of [30, 31, central + 42]) {
    const copy = Buffer.from(zip)
    copy[offset] ^= 1
    await assert.rejects(unpack(copy), /structure|CRC/)
  }
  await assert.rejects(unpack(zip.subarray(0, -1)), /incomplete/)
  const deflated = await pack([source('x', text)])
  const index = deflated.readUInt32LE(deflated.length - 6)
  deflated.writeUInt32LE(1, index - 4)
  await assert.rejects(unpack(deflated), /structure/)
  deflated.writeUInt32LE(1, index + 24)
  await assert.rejects(unpack(deflated), /exceeds/)
})

test('refuse unsafe paths, duplicate names, aliases and symlinks', async () => {
  const dangerous = pythonZip(`
    link = ZipInfo("link")
    link.external_attr = 0o120777 << 16
    z.writestr(link, b"target")
`)
  await assert.rejects(unpack(dangerous), /Links/)
  for (const paths of [['../b'], ['/x'], ['C:/x'], ['con.txt'], ['a\\b'], ['A', 'a'],
    ['e\u0301.txt', 'é.txt'], ['dir', 'dir/file'], ['dir/a', 'Dir/b']]) {
    const script = 'for path in ' + JSON.stringify(paths) + ': z.writestr(path,b"")'
    await assert.rejects(unpack(pythonZip(script)), /Unsafe|Duplicate/)
    await assert.rejects(pack(paths.map(p => source(p))), /Unsafe|Duplicate/)
  }
})

test('recognize unsupported compression, encryption and ZIP64', async () => {
  await assert.rejects(unpack(pythonZip('z.writestr("data", b"123", ZIP_BZIP2)')), /method 12/)
  await assert.rejects(unpack(pythonZip('with z.open("x", "w", force_zip64=True) as f: f.write(b"Hi")')), /ZIP64/)
  const zip = await pack([source('x', 'hello')])
  zip[zip.readUInt32LE(zip.length - 6) + 8] |= 1
  await assert.rejects(unpack(zip), /Encrypted/)
})

test('bound count and sizes before writing, stop on a rejected sink', async () => {
  const huge = { path: 'huge', dir: false, blob: { size: 0xffffffff } as Blob }
  await assert.rejects(pack([huge]), /ZIP64/)
  await assert.rejects(pack(Array(10001).fill(fixtures[0])), /10,000/)
  let calls = 0
  await assert.rejects(writeZip(fixtures, 'balanced', async () => {
    if (++calls === 4) throw Error('out of space')
  }, () => {}), /out of space/)
  assert.equal(calls, 4)
})
