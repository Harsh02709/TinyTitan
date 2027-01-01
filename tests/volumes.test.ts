import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import type { Source } from '../web/common'
import { readVolumes } from '../web/volumes'

const golden = readFileSync('tests/golden.hex', 'utf8').trim()
const archive = Buffer.from(golden, 'hex')
const native = resolve(process.env.TINYTITAN || 'build/tinytitan')
const noop = () => () => {}
const source = (path: string, data: Buffer | string = '', dir = false): Source =>
  ({path, blob:new Blob([data]), dir})

// Construct sets independently, using zlib for the expected checksums.
function volumes(data: Buffer, width: number) {
  const parts: Source[] = []
  let text = 'TTVOLUMES\t1\t' + data.length + '\t' + width + '\n'
  for (let i = 0; i < data.length; i += width) {
    const bytes = data.subarray(i, i + width)
    parts.push(source('part-' + String(parts.length + 1).padStart(4, '0'), bytes))
    text += crc32(bytes) + '\n'
  }
  return [source('volumes.txt', text), ...parts]
}

test('open native split files out of order with or without the enclosing folder', async t => {
  const root = mkdtempSync(join(tmpdir(), 'tinytitan-'))
  t.after(() => rmSync(root, {recursive:true, force:true}))
  writeFileSync(join(root, 'tiny.harsh'), archive)
  execFileSync(native, ['split', '7', 'tiny.harsh', 'parts'], {cwd:root, timeout:30000})
  const bare = readdirSync(join(root, 'parts')).sort().reverse().map(path =>
    source(path, readFileSync(join(root, 'parts', path))))
  const folder = bare.map(f => ({...f, path:'खेल/' + f.path}))
  for (const files of [bare, folder, [...folder, source('खेल', '', true)]]) {
    let done = 0
    const result = await readVolumes(files, total => {
      assert.equal(total, archive.length)
      return bytes => { done += bytes }
    })
    assert.equal(result.count, 9)
    assert.equal(done, archive.length)
    assert.deepEqual(Buffer.from(await result.archive.arrayBuffer()), archive)
  }
})

test('stream large parts and verify exact reads and all CRCs', async () => {
  const block = 1 << 20
  const data = Buffer.alloc(block + 37, 83)
  const files = volumes(data, block + 2)
  const original = files[1].blob
  const deltas: number[] = []
  const joined = await readVolumes(files, () => bytes => deltas.push(bytes))
  assert.deepEqual(deltas, [block, 2, 35])
  assert.deepEqual(Buffer.from(await joined.archive.arrayBuffer()), data)
  files[1] = source('part-0001', Buffer.alloc(block + 2, 22))
  await assert.rejects(readVolumes(files, noop), /CRC-32 mismatch in part-0001/)
  files[1].blob = { size: original.size, slice: () => new Blob(['short']) } as Blob
  await assert.rejects(readVolumes(files, noop), /Could not read/)
  const single = await readVolumes(volumes(archive, 4294967295), noop)
  assert.deepEqual(Buffer.from(await single.archive.arrayBuffer()), archive)
})

test('reject noncanonical manifests before checking payloads', async () => {
  const oversized = source('volumes.txt', 'TTVOLUMES\t1\t4294967297\t4294967295\n1\n2\n')
  await assert.rejects(readVolumes([oversized], noop), /4 GiB/)
  const [index, ...parts] = volumes(archive, 16)
  const text = await index.blob.text()
  const [header, first] = text.split('\n')
  const rest = text.slice(header.length)
  for (const bad of [
    '', text.slice(1), text.slice(0, -1), text + '\n', text + '0\n', text.replaceAll('\n', '\r\n'),
    '\ufeff' + text, Buffer.concat([Buffer.from(text), Buffer.from([0xff])]), Buffer.alloc(65537),
    text.replace('\t1\t', '\t2\t'), text.replace(first, '0' + first), text.replace(first, '4294967296'),
    ...['061', '0', '24', '-61', ' 61', '18446744073709551615'].map(n => 'TTVOLUMES\t1\t' + n + '\t16' + rest),
    ...['016', '0', '16 ', '+16', '0x10', '4294967296'].map(n => 'TTVOLUMES\t1\t61\t' + n + rest),
    'TTVOLUMES\t1\t4097\t1\n' + '0\n'.repeat(4097),
  ]) await assert.rejects(readVolumes([source(index.path, bad), ...parts], noop), /Invalid volumes.txt/)
})

test('validate all names and lengths before reading the first part', async () => {
  const files = volumes(archive, 16)
  const end = files.at(-1)!
  const prefix = files.slice(0, -1)
  const first = files[1].blob
  let reads = 0
  files[1].blob = {size:first.size, slice() { reads++; return first }} as Blob
  for (const bad of [
    [], files.slice(1), prefix, [...files, files[1]], [...files, source('extra')],
    [...prefix, source('part-0004', 'x')], [...prefix, source('part-0004', Buffer.alloc(14))],
    [...prefix, {...end, path:'PART-0004'}], [...prefix, {...end, path:'other/part-0004'}],
    [...files, source('folder', '', true)], Array(4099).fill(files[0]),
    ...['../', 'a/b/', 'aux/', '/'].map(root => files.map(f => ({...f, path:root + f.path}))),
  ]) await assert.rejects(readVolumes(bad, noop))
  assert.equal(reads, 0)
})
