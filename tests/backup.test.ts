import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { appendVersion, createBackup, inspectBackup, restoreVersion, sampleBuilds } from '../web/backup-format'
import { crc32, type Source } from '../web/common'
import { folderInput, drop } from '../web/files'
import { writeHarsh } from '../web/harsh'

const original = globalThis.fetch
globalThis.fetch = async url => {
  assert.equal(url, './codec.wasm')
  return new Response(readFileSync('public/codec.wasm'))
}
after(() => { globalThis.fetch = original })

const source = (path: string, bytes: string | Uint8Array, dir = false) => ({ path, blob: new Blob([bytes]), dir })

test('folder scans stop before opening files over the remaining entry limit or after cancellation', async () => {
  const controller = new AbortController()
  let opened = 0
  const child = { kind:'file', async getFile() { opened++; return new Blob(['data']) } }
  const root = {
    kind:'directory', name:'demo',
    async *entries() { yield ['a', child]; yield ['b', child] },
  } as unknown as FileSystemDirectoryHandle
  await assert.rejects(folderInput(root, controller.signal, 2), /Too many items/)
  assert.equal(opened, 1)
  await assert.rejects(drop({items:[], files:[{},{}]} as unknown as DataTransfer, controller.signal, 1), /Too many items/)
  controller.abort()
  await assert.rejects(folderInput(root, controller.signal), {name:'AbortError'})
  assert.equal(opened, 1)
})

async function checkVersion(archive: Blob, n: number, files: Source[], paths?: string[]) {
  const restored = await restoreVersion(archive, n, undefined, paths)
  assert.equal(restored.length, files.length)
  for (const [i, { path, dir, blob }] of restored.entries()) {
    const expected = files[i]
    assert.equal(path, expected.path)
    assert.equal(dir, expected.dir)
    assert.deepEqual(await blob.arrayBuffer(), await expected.blob.arrayBuffer())
  }
}

test('edited, renamed, deleted and duplicated files restore independently, including empty items', async () => {
  const versions = sampleBuilds()
  const sample = await createBackup(versions)
  const sizes = versions.map(files => files.reduce((n, file) => n + file.blob.size, 0))
  assert.equal(sample.logical, sizes[0] + sizes[1] + sizes[2])
  // Three original track chunks, one edit, two rule variants and the draft.
  assert.equal(sample.payload, 4 * 65536 + 2 * 7 + 9)
  const inspected = await inspectBackup(sample.archive)
  assert.deepEqual(inspected.versions, sample.versions)
  const [first, second, third] = inspected.versions
  assert.ok(first.entries.every(e => e.change === 'added'))
  assert.deepEqual(first.removed, [])
  assert.deepEqual(second.removed, ['game/draft.txt', 'game/track.bin'])
  assert.deepEqual(second.entries, [
    { path:'game/renamed.bin', size:3 * 65536, dir:false, change:'added' },
    { path:'game/rules.txt', size:7, dir:false, change:'changed' },
  ])
  assert.deepEqual(third.removed, [])
  assert.deepEqual(third.entries.map(e => [e.path, e.change]), [
    ['game/copy.bin', 'added'], ['game/renamed.bin', 'changed'], ['game/rules.txt', 'unchanged'],
  ])
  let measured = 0
  for (const [i, files] of versions.entries()) {
    await checkVersion(sample.archive, i, files)
    await writeHarsh(files, 'balanced', async data => { measured += data.length }, () => {})
  }
  assert.equal(sample.baseline, measured)
  assert.equal(inspected.baseline, measured)
  const final = [source('empty', '', true), source('खेल/🎲.log', ''), source('tiny', 'x')]
  const updated = await appendVersion(sample.archive, final)
  await checkVersion(updated.archive, 3, final)
  await checkVersion(updated.archive, 0, versions[0])
  await assert.rejects(restoreVersion(sample.archive, 3))
  await assert.rejects(appendVersion(updated.archive, [source('a',''), source('A','')]), /conflicting/)
  await checkVersion(updated.archive, 3, final)
})

test('a CRC-32 collision cannot silently merge distinct chunks', async () => {
  const a = Buffer.from('36096e1a0ca61958', 'hex')
  const b = Buffer.from('3fa3d1758effae4f', 'hex')
  assert.equal(crc32(a), crc32(b))
  const files = [source('first', a), source('second', b), source('copy', a)]
  const backup = await appendVersion(undefined, files)
  assert.equal(backup.payload, 16)
  assert.equal(backup.logical, 24)
  await checkVersion(backup.archive, 0, files)
  const prefix = Buffer.alloc(65536, 42)
  const edited = await createBackup([a, b].map(tail => [source('level', Buffer.concat([prefix, tail]))]))
  assert.equal(edited.versions[1].entries[0].change, 'changed')
})

async function container(manifest: string, chunks: Source[] = []) {
  const output: Uint8Array[] = []
  await writeHarsh([source('backup.txt', manifest), ...chunks], 'store',
    async data => { output.push(data) }, () => {})
  return new Blob(output)
}

test('compare bytes when an imported archive stores the same content in different chunks', async () => {
  const archive = await container('TTBACKUP\t1\nV\nF\tf\t1\t3904355907\t0\nV\nF\tf\t1\t3904355907\t1\n',
    [source('chunks/0', 'a'), source('chunks/1', 'a')])
  const { versions } = await inspectBackup(archive)
  assert.equal(versions[1].entries[0].change, 'unchanged')
})

test('selection is exact, unique and scoped to one snapshot, including empty directories', async () => {
  const folder = source('खेल', '', true)
  const child = source('खेल/🎲.log', 'dice')
  const empty = source('empty', '')
  const other = source('other', 'different')
  const { archive, versions } = await createBackup([
    [source('empty', '', true), source('old', 'previous'), folder],
    [folder, other, child, empty],
  ])
  assert.deepEqual(versions[1].removed, ['old'])
  assert.deepEqual(versions[1].entries.map(e => [e.path, e.change]), [
    ['empty', 'changed'], ['other', 'added'], ['खेल', 'unchanged'], ['खेल/🎲.log', 'added'],
  ])
  await checkVersion(archive, 1, [folder], [folder.path])
  await checkVersion(archive, 1, [child, empty], [empty.path, child.path])
  for (const invalid of [[], ['old'], ['खेल/'], ['EMPTY'], ['other','other'], ['../bad'], ['other','missing']])
    await assert.rejects(restoreVersion(archive, 1, undefined, invalid), /select/i)
  await assert.rejects(restoreVersion(archive, 0, undefined, [child.path]), /selection/)
})

test('selective recovery reads and verifies just the requested payloads', async () => {
  const manifest = 'TTBACKUP\t1\nV\nF\tgood\t1\t3904355907\t0\nF\tbad\t1\t1908338681\t1\n'
  const archive = await container(manifest, [source('chunks/0', 'a'), source('chunks/1', 'b')])
  await inspectBackup(archive)
  const raw = new Uint8Array(await archive.arrayBuffer())
  raw[raw.length - 22] ^= 1
  const damaged = new Blob([raw])
  await assert.rejects(restoreVersion(damaged, 0), /CRC/)
  await assert.rejects(restoreVersion(damaged, 0, undefined, ['bad']), /CRC/)
  await checkVersion(damaged, 0, [source('good', 'a')], ['good'])
  const wrongChecksum = await container(manifest.replace('1908338681', '0'),
    [source('chunks/0', 'a'), source('chunks/1', 'b')])
  await assert.rejects(restoreVersion(wrongChecksum, 0, undefined, ['bad']), /CRC/)
})

test('enforce backup structure, names, checksums and decoded budgets inside valid containers', async () => {
  const header = 'TTBACKUP\t1\nV\n'
  const chunk = source('chunks/0', 'a')
  const record = 'F\tf\t1\t3904355907\t0\n'
  const valid = await container(header + record, [chunk])
  await checkVersion(valid, 0, [source('f', 'a')])
  for (const bad of [
    header.replace('1', '2') + record, 'TTBACKUP\t1\n' + record, header + 'V\n' + record,
    header + record.replace('f', '../out'), header + record + 'D\tF\n', header + 'D\tx\n',
    header + record.replace('3904355907', '0'), header + record.replace('0\n', '1\n'),
    header + record.replace('0\n', '-1\n'), header + record.replace('0\n', '0,0\n'),
    header + record.replace('1', '2'), header + record.slice(0, -1),
  ]) {
    await assert.rejects(inspectBackup(await container(bad, [chunk])))
  }
  await assert.rejects(inspectBackup(await container(header + record, [source('other', 'a')])))
  await assert.rejects(inspectBackup(valid.slice(0, -1)))
  const raw = new Uint8Array(await valid.arrayBuffer())
  raw[raw.length - 22] ^= 1
  await assert.rejects(inspectBackup(new Blob([raw])), /CRC/)
  const many = 'F\tx\t67108864\t0\t' + Array(1024).fill(0).join(',') + '\n'
  await assert.rejects(inspectBackup(await container(header + many + 'V\n' + many,
    [source('chunks/0', new Uint8Array(65536))])), /64 MiB/)
  await assert.rejects(createBackup(Array(33).fill([chunk])), /32 versions/)
  await assert.rejects(createBackup([Array(4097).fill(chunk)]), /4,096/)
  await assert.rejects(createBackup([[{ path:'a', dir:false, blob:{ size:67108865 } as Blob }]]), /64 MiB/)
})
