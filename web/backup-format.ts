// Versioned Backup is a collection of regular files inside a v1 .harsh container.
// Only the manifest names snapshots. A chunk can contain bytes, never references.
import { crc32, validatePaths, type Entry, type Source } from './common'
import { readHarsh, writeHarsh } from './harsh'
import { backupEntryLimit as maxEntries } from './jobs'

const chunkSize = 64 * 1024
const maxLogical = 64 * 1024 * 1024
const maxIndex = 2 * 1024 * 1024
const maxArchive = 68 * 1024 * 1024
const maxVersions = 32
const maxChunks = maxEntries + maxLogical / chunkSize
const manifestName = 'backup.txt'
const signature = 'TTBACKUP\t1'
const chunkName = (id: number) => 'chunks/' + id
const file = (path: string, blob: Blob): Source => ({ path, dir: false, blob })

type Item = { path: string; dir: boolean; size: number; crc: number; parts: number[] }
type Progress = (stage: string, done: number, total: number) => void
const noop: Progress = () => {}

function requireValid(ok: boolean) {
  if (!ok) throw Error('Invalid or unsupported versioned backup. Try an intact .ttbackup file.')
}

function limits(versions: number, entries: number, bytes: number) {
  if (versions > maxVersions || entries > maxEntries || bytes > maxLogical)
    throw Error('Backups support 32 versions, 4,096 items and 64 MiB in total before sharing.')
}

function inputSize(versions: Source[][]) {
  let count = 0, total = 0
  requireValid(versions.length > 0)
  for (const files of versions) {
    if (!files.length) throw Error('Choose a nonempty snapshot.')
    limits(versions.length, count += files.length, total)
    validatePaths(files)
    for (const f of files) {
      requireValid(!f.dir || f.blob.size === 0)
      limits(versions.length, count, total += f.blob.size)
    }
  }
  return total
}

function equal(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

async function contents(blob: Blob) {
  const data = new Uint8Array(await blob.arrayBuffer())
  if (data.length !== blob.size) throw Error('A source file changed. Select it again.')
  return data
}

// CRC narrows the candidates. Sharing requires an exact comparison. Limiting
// each bucket keeps a deliberately bad hash distribution from causing a long scan.
async function collect(versions: Source[][], progress: Progress) {
  const total = inputSize(versions)
  const chunks: Blob[] = []
  const byCRC = new Map<number, number[]>()
  const lines: string[] = [signature]
  let done = 0
  progress('Comparing chunks', 0, total)
  for (const files of versions) {
    lines.push('V')
    for (const { path, dir, blob } of files) {
      if (dir) {
        lines.push('D\t' + path)
        continue
      }
      const parts: number[] = []
      let crc = 0
      for (let start = 0; start < blob.size; start += chunkSize) {
        const piece = blob.slice(start, start + chunkSize)
        const bytes = await contents(piece)
        crc = crc32(bytes, crc)
        const key = crc32(bytes)
        const candidates = byCRC.get(key) ?? []
        let id = chunks.length
        for (const candidate of candidates) {
          const existing = chunks[candidate]
          if (existing.size === piece.size && equal(bytes, await contents(existing))) {
            id = candidate
            break
          }
        }
        if (id === chunks.length) {
          chunks.push(piece)
          if (candidates.length < 8) {
            candidates.push(id)
            byCRC.set(key, candidates)
          }
        }
        parts.push(id)
        progress('Comparing chunks', done += bytes.length, total)
      }
      // Portable names cannot contain tabs or newlines.
      lines.push(['F', path, blob.size, crc, parts.join(',')].join('\t'))
    }
  }
  const manifest = new Blob([lines.join('\n') + '\n'])
  if (manifest.size > maxIndex) throw Error('Backup index exceeds 2 MiB. Use shorter paths or fewer files.')
  return [file(manifestName, manifest), ...chunks.map((blob, id) => file(chunkName(id), blob))]
}

function decimal(value: string) {
  requireValid(/^(0|[1-9][0-9]{0,9})$/.test(value))
  return Number(value)
}

// Reject unsafe names, dangling references and oversize expansions before
// reading any file data. In particular, the logical limit counts every use.
function parse(text: string, chunks: Entry[]) {
  const versions: Item[][] = []
  const used = new Set<number>()
  let start = signature.length + 1, count = 0, total = 0
  requireValid(text.startsWith(signature + '\n'))
  while (start < text.length) {
    const end = text.indexOf('\n', start)
    requireValid(end >= start && end - start <= 8192)
    const line = text.slice(start, end)
    start = end + 1
    if (line === 'V') {
      versions.push([])
      limits(versions.length, count, total)
      continue
    }
    const [type, path, sizeText, crcText, ids, ...extra] = line.split('\t')
    const dir = type === 'D'
    requireValid(versions.length > 0 && !!path && !extra.length &&
      (dir ? sizeText === undefined : type === 'F' && ids !== undefined))
    const size = dir ? 0 : decimal(sizeText)
    const crc = dir ? 0 : decimal(crcText)
    limits(versions.length, ++count, total += size)
    const parts = ids ? ids.split(',').map(decimal) : []
    requireValid(crc <= 0xffffffff && (size > 0 || crc === 0) && parts.length === Math.ceil(size / chunkSize))
    for (const [i, id] of parts.entries()) {
      requireValid(chunks[id]?.size === Math.min(chunkSize, size - i * chunkSize))
      used.add(id)
    }
    versions[versions.length - 1].push({ path, dir, size, crc, parts })
  }
  requireValid(used.size === chunks.length && versions.length > 0)
  for (const files of versions) {
    requireValid(files.length > 0)
    validatePaths(files)
  }
  return versions
}

async function readBlob(entry: Entry) {
  // Callers bound the manifest to 2 MiB and each payload to 64 KiB.
  const bytes = new Uint8Array(entry.size)
  let pos = 0
  for await (const part of entry.read()) {
    bytes.set(part, pos)
    pos += part.length
  }
  requireValid(pos === entry.size)
  return new Blob([bytes])
}

async function index(archive: Blob) {
  if (archive.size > maxArchive) throw Error('Backup exceeds the 68 MiB archive limit.')
  const [manifest, ...chunks] = await readHarsh(archive)
  requireValid(manifest?.path === manifestName && !manifest.dir && manifest.size <= maxIndex &&
    chunks.length <= maxChunks)
  chunks.forEach((c, i) => requireValid(c.path === chunkName(i) && !c.dir && c.size > 0 && c.size <= chunkSize))
  const decoded = await readBlob(manifest)
  const text = new TextDecoder('utf-8', { fatal:true, ignoreBOM:true }).decode(await decoded.arrayBuffer())
  return { versions: parse(text, chunks), chunks, manifest: manifest.size }
}

type Index = Awaited<ReturnType<typeof index>>
const sum = (items: { size: number }[]) => items.reduce((n, item) => n + item.size, 0)

async function materialize(chunks: Entry[], versions: Item[][], progress: Progress, originals?: Source[][]) {
  const cache = new Map<number, Blob>()
  const restored: Source[][] = []
  const total = sum(versions.flat())
  const stage = originals ? 'Comparing restored bytes' : 'Checking file checksums'
  let done = 0
  progress(stage, 0, total)
  if (originals) requireValid(originals.length === versions.length)
  for (const [v, items] of versions.entries()) {
    if (originals) requireValid(originals[v].length === items.length)
    const files: Source[] = []
    for (const [i, { path, dir, size, crc, parts }] of items.entries()) {
      const original = originals?.[v][i]
      if (original) requireValid(original.path === path && original.dir === dir && original.blob.size === size)
      const pieces: Blob[] = []
      let actual = 0, offset = 0
      for (const id of parts) {
        if (!cache.has(id)) cache.set(id, await readBlob(chunks[id]))
        const piece = cache.get(id)!
        const bytes = await contents(piece)
        actual = crc32(bytes, actual)
        if (original && !equal(bytes, await contents(original.blob.slice(offset, offset + piece.size))))
          throw Error('The restored bytes differ from the source. Select the snapshot again.')
        pieces.push(piece)
        offset += piece.size
        progress(stage, done += piece.size, total)
      }
      if (actual !== crc || offset !== size) throw Error('Restored file size or CRC-32 mismatch.')
      files.push({ path, dir, blob: new Blob(pieces) })
    }
    restored.push(files)
  }
  return restored
}

export async function restoreVersion(archive: Blob, version: number, progress: Progress = noop, paths?: string[]) {
  const { chunks, versions } = await index(archive)
  requireValid(Number.isInteger(version) && version >= 0 && version < versions.length)
  let entries = versions[version]
  // Filter the validated manifest in storage order. A directory is an explicit
  // item, so choosing it never adds unselected descendants to the output.
  if (paths !== undefined) {
    if (!Array.isArray(paths) || !paths.length || paths.length > entries.length)
      throw Error('Select one or more items from this version.')
    const selected = new Set(paths)
    entries = entries.filter(item => selected.has(item.path))
    if (entries.length !== paths.length) throw Error('Invalid selection. Choose items from this version again.')
  }
  const [files] = await materialize(chunks, [entries], progress)
  return files
}

type VersionEntry = Pick<Item, 'path' | 'dir' | 'size'> & { change: 'added' | 'changed' | 'unchanged' }
type CheckedItem = { item: Item; blob: Blob }

async function sameItem(previous: CheckedItem, current: CheckedItem) {
  const a = previous.item, b = current.item
  if (a.dir !== b.dir || a.size !== b.size || a.crc !== b.crc) return false
  // Both items have passed checksum verification. An identical chunk number
  // references the same bytes. A writer can also store equal bytes twice.
  for (const [i, id] of a.parts.entries()) {
    if (id === b.parts[i]) continue
    const start = i * chunkSize, end = start + chunkSize
    if (!equal(await contents(previous.blob.slice(start, end)), await contents(current.blob.slice(start, end)))) return false
  }
  return true
}

async function describeVersions(snapshots: Item[][], files: Source[][]) {
  const versions = []
  let previous = new Map<string, CheckedItem>()
  for (const [v, items] of snapshots.entries()) {
    const current = new Map<string, CheckedItem>()
    const entries: VersionEntry[] = []
    for (const [i, item] of items.entries()) {
      const { path, dir, size } = item
      const old = previous.get(path)
      const next = { item, blob: files[v][i].blob }
      current.set(path, next)
      const change = !old ? 'added' : await sameItem(old, next) ? 'unchanged' : 'changed'
      entries.push({ path, dir, size, change })
    }
    const removed = [...previous.keys()].filter(path => !current.has(path)).sort()
    entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    versions.push({ size: sum(items), count: items.length, entries, removed })
    previous = current
  }
  return versions
}

async function summarize(archive: Blob, parsed: Index, files: Source[][], progress: Progress) {
  const logical = sum(parsed.versions.flat())
  const payload = sum(parsed.chunks)
  const versions = await describeVersions(parsed.versions, files)
  // Measure independent archives of exactly the same trees and payloads.
  let baseline = 0, done = 0
  const stage = 'Measuring separate archives'
  progress(stage, 0, logical)
  for (const snapshot of files) {
    await writeHarsh(snapshot, 'balanced', async data => { baseline += data.length },
      n => progress(stage, done += n, logical))
  }
  return { archive, versions, logical, payload, manifest: parsed.manifest, baseline }
}

export type Backup = Awaited<ReturnType<typeof summarize>>

export async function inspectBackup(archive: Blob, progress: Progress = noop) {
  const parsed = await index(archive)
  const files = await materialize(parsed.chunks, parsed.versions, progress)
  return summarize(archive, parsed, files, progress)
}

export async function createBackup(versions: Source[][], progress: Progress = noop) {
  const entries = await collect(versions, progress)
  const total = entries.reduce((n, f) => n + f.blob.size, 0)
  let size = 0, done = 0
  const output: BlobPart[] = []
  const stage = 'Compressing backup'
  progress(stage, 0, total)
  await writeHarsh(entries, 'balanced', async data => {
    if ((size += data.length) > maxArchive) throw Error('Backup exceeds the 68 MiB archive limit.')
    output.push(data.slice())
  }, n => progress(stage, done += n, total))
  const archive = new Blob(output)
  const parsed = await index(archive)
  const checked = await materialize(parsed.chunks, parsed.versions, progress, versions)
  return summarize(archive, parsed, checked, progress)
}

export async function appendVersion(base: Blob | undefined, files: Source[], progress: Progress = noop) {
  const size = inputSize([files])
  if (!base) return createBackup([files], progress)
  const { versions, chunks } = await index(base)
  limits(versions.length + 1, versions.flat().length + files.length,
    sum(versions.flat()) + size)
  const previous = await materialize(chunks, versions, progress)
  return createBackup([...previous, files], progress)
}

export function sampleBuilds(): Source[][] {
  const map = Uint8Array.from({ length: 3 * chunkSize }, (_, i) => ((i * 17) ^ (i >> 12)) & 255)
  const updated = map.slice()
  updated[chunkSize + 42] ^= 1
  const oldMap = new Blob([map])
  const newMap = new Blob([updated])
  const rules = (level: number) => file('game/rules.txt', new Blob(['Laps ' + level + '\n']))
  return [
    [file('game/track.bin', oldMap), rules(2), file('game/draft.txt', new Blob(['Prototype']))],
    [file('game/renamed.bin', oldMap), rules(3)],
    [file('game/renamed.bin', newMap), rules(3), file('game/copy.bin', newMap)]
  ]
}
