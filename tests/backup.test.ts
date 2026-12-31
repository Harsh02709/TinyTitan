import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { appendVersion, createBackup, inspectBackup, restoreVersion, sampleBuilds } from '../web/backup-format'
import { crc32, type Source } from '../web/common'
import { writeHarsh } from '../web/harsh'

const original = globalThis.fetch
globalThis.fetch = async url => {
  assert.equal(url, './codec.wasm')
  return new Response(readFileSync('public/codec.wasm'))
}
after(() => { globalThis.fetch = original })

const source = (path: string, bytes: string | Uint8Array, dir = false) => ({ path, blob: new Blob([bytes]), dir })
async function checkVersion(archive: Blob, n: number, files: Source[]) {
  const restored = await restoreVersion(archive, n)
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
})

async function container(manifest: string, chunks: Source[] = []) {
  const output: Uint8Array[] = []
  await writeHarsh([source('backup.txt', manifest), ...chunks], 'store',
    async data => { output.push(data) }, () => {})
  return new Blob(output)
}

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
