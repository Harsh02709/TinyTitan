import { Deflate, deflateSync } from 'fflate'
import { CapacityError } from './jobs'
import {
  crc32, validatePaths, type Entry, type Preset, type Progress, type Sink, type Source,
} from './common'

const LOCAL = 0x04034b50
const DESCRIPTOR = 0x08074b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const UTF8 = 1 << 11
const DEFERRED = 1 << 3
const LIMIT = 0xffffffff // Reserved as the ZIP64 sentinel.
const MAX_ENTRIES = 10_000
const MAX_INDEX = 16 * 1024 * 1024
const CHUNK = 256 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function check32(value: number, writing = false) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid ZIP size.')
  if (value >= LIMIT) {
    const message = 'This archive needs ZIP64. Try smaller groups of files.'
    if (writing) throw new CapacityError(message)
    throw Error(message)
  }
}

function checkCount(count: number) {
  if (count > MAX_ENTRIES) throw new Error('ZIP has more than 10,000 entries.')
}

function header(length: number, signature: number) {
  const view = new DataView(new ArrayBuffer(length))
  view.setUint32(0, signature, true)
  return view
}

function sizes(view: DataView, start: number, crc: number, packed: number, size: number) {
  view.setUint32(start, crc, true)
  view.setUint32(start + 4, packed, true)
  view.setUint32(start + 8, size, true)
}

async function bytes(blob: Blob, start: number, length: number) {
  const data = new Uint8Array(await blob.slice(start, start + length).arrayBuffer())
  if (data.length !== length) throw new Error('Unexpected end of file.')
  return data
}

async function* chunks(blob: Blob) {
  for (let start = 0; start < blob.size; start += CHUNK) {
    yield await bytes(blob, start, Math.min(CHUNK, blob.size - start))
  }
}

type Level = 0 | 1 | 6 | 9
type StartPass = (kind: 'ultra' | 'store', total: number) => Progress

async function choose(blob: Blob, preset: Preset, startPass?: StartPass): Promise<Level> {
  if (blob.size === 0 || preset === 'store') return 0
  if (preset === 'balanced') return 6
  if (preset === 'maximum') return 9
  if (preset === 'ultra') {
    const testing = startPass?.('ultra', blob.size)
    // Count candidate sizes in parallel without retaining either complete stream.
    let balanced = 16, maximum = 16 // Include each DEFLATE stream's data descriptor.
    const a = new Deflate({ level: 6 }, data => { balanced += data.length })
    const b = new Deflate({ level: 9 }, data => { maximum += data.length })
    let done = 0
    for await (const data of chunks(blob)) {
      done += data.length
      a.push(data, done === blob.size)
      b.push(data, done === blob.size)
      testing?.(data.length)
    }
    if (Math.min(balanced, maximum) >= blob.size) return 0
    return balanced <= maximum ? 6 : 9
  }

  const width = Math.min(16 * 1024, blob.size)
  const last = blob.size - width
  const starts = preset === 'auto' && last > 0 ? [0, Math.floor(last / 2), last] : [0]
  let packed = 0
  for (const start of starts) {
    packed += deflateSync(await bytes(blob, start, width), { level: 1 }).length
  }
  const fraction = packed / (width * starts.length)
  if (fraction >= 0.99) return 0
  return preset === 'fast' || fraction < 0.10 ? 1 : 6
}

export async function writeZip(
  files: Source[], preset: Preset, sink: Sink, progress: Progress,
  chosen?: (method: string) => void, startPass?: StartPass,
) {
  checkCount(files.length)
  validatePaths(files)
  let minimum = 22
  for (const { path, dir, blob } of files) {
    check32(blob.size, true)
    if (dir && blob.size) throw new Error('A directory cannot contain file data.')
    const length = encoder.encode(path).length
    if (length > 1024) throw new Error('ZIP path exceeds 1,024 bytes.')
    minimum += 76 + 2 * (length + Number(dir))
    if (preset === 'store') minimum += blob.size
  }
  check32(minimum, true)

  let offset = 0
  const index: Uint8Array[] = []
  async function write(data: Uint8Array) {
    if (!data.length) return
    check32(offset + data.length, true)
    await sink(data)
    offset += data.length
  }

  for (const { path, dir, blob } of files) {
    // Single-chunk files stay on the aggregate meter, even in large trees.
    const prepare = blob.size > CHUNK ? startPass : undefined
    const level = await choose(blob, preset, prepare)
    if (!dir) chosen?.(level ? 'DEFLATE ' + level : 'Store')
    // Some sequential ZIP readers require the sizes and CRC up front for Store.
    let expected = 0
    if (!level) {
      const checking = prepare?.('store', blob.size)
      for await (const raw of chunks(blob)) {
        expected = crc32(raw, expected)
        checking?.(raw.length)
      }
    }
    // Restore the archive-wide meter without counting either prepass twice.
    if (prepare && (preset === 'ultra' || !level)) progress(0)
    const start = offset
    const name = encoder.encode(dir ? path + '/' : path)
    const local = header(30 + name.length, LOCAL)
    local.setUint16(4, 20, true)
    local.setUint16(6, UTF8 | (level ? DEFERRED : 0), true)
    local.setUint16(8, level ? 8 : 0, true)
    local.setUint16(12, 33, true) // 1980-01-01
    if (!level) sizes(local, 14, expected, blob.size, blob.size)
    local.setUint16(26, name.length, true)
    const record = new Uint8Array(local.buffer)
    record.set(name, 30)
    await write(record)

    const bodyStart = offset
    let crc = 0, consumed = 0
    const pending: Uint8Array[] = []
    const stream = level ? new Deflate({ level }, data => pending.push(data)) : null
    for await (const raw of chunks(blob)) {
      crc = crc32(raw, crc)
      consumed += raw.length
      if (stream) {
        stream.push(raw, consumed === blob.size)
        for (const packed of pending) await write(packed)
        pending.length = 0
      } else {
        await write(raw)
      }
      progress(raw.length)
    }
    const packed = offset - bodyStart
    if (stream) {
      const descriptor = header(16, DESCRIPTOR)
      sizes(descriptor, 4, crc, packed, consumed)
      await write(new Uint8Array(descriptor.buffer))
    } else if (crc !== expected) {
      throw new Error('A file changed during compression. Select the files again.')
    }

    const central = header(46 + name.length, CENTRAL)
    central.setUint16(4, 20, true)
    const item = new Uint8Array(central.buffer)
    item.set(record.subarray(4, 30), 6)
    sizes(central, 16, crc, packed, consumed)
    central.setUint32(38, dir ? 16 : 0, true)
    central.setUint32(42, start, true)
    item.set(name, 46)
    index.push(item)
  }

  const directory = offset
  for (const item of index) await write(item)
  const end = header(22, END)
  end.setUint16(8, index.length, true)
  end.setUint16(10, index.length, true)
  end.setUint32(12, offset - directory, true)
  end.setUint32(16, directory, true)
  await write(new Uint8Array(end.buffer))
}

function requireZip(ok: boolean) {
  if (!ok) throw new Error('Damaged or unsupported ZIP structure. Try the original archive.')
}

function view(data: Uint8Array) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength)
}

function filename(data: Uint8Array) {
  try {
    return decoder.decode(data)
  } catch {
    throw new Error('This ZIP uses a legacy filename encoding. Save it again with UTF-8 names.')
  }
}

function regularEntry(type: number, dir: boolean, special: boolean) {
  if (special || (type && type !== (dir ? 4 : 8))) {
    throw new Error('Links, devices and special ZIP entries are unsupported.')
  }
}

// Both headers must agree on a single path and file type. Some ZIP writers
// put link targets or device information only in a Unix extra field.
function extras(data: Uint8Array, name: Uint8Array, dir: boolean) {
  const fields = view(data)
  let pos = 0
  while (pos < data.length) {
    requireZip(pos + 4 <= data.length)
    const id = fields.getUint16(pos, true)
    const length = fields.getUint16(pos + 2, true)
    pos += 4
    requireZip(pos + length <= data.length)
    if (id === 1) throw new Error('ZIP64 archives are unsupported.')
    if (id === 0x000d) {
      // PKWARE Unix stores link targets or device numbers after the fixed data.
      regularEntry(0, dir, length > 12)
    }
    if (id === 0x756e) {
      // ASi Unix has a CRC, mode, size/device and IDs, then an optional link.
      requireZip(length >= 14 && fields.getUint32(pos, true) === crc32(data.subarray(pos + 4, pos + length)))
      regularEntry(fields.getUint16(pos + 4, true) >>> 12, dir, length > 14)
    }
    if (id === 0x7075) {
      requireZip(length === name.length + 5 && fields.getUint8(pos) === 1 &&
        fields.getUint32(pos + 1, true) === crc32(name) &&
        name.every((byte, i) => data[pos + 5 + i] === byte))
    }
    pos += length
  }
}

interface RecordInfo {
  path: string
  dir: boolean
  method: number
  flags: number
  offset: number
  size: number
  packed: number
  crc: number
}

async function directory(blob: Blob) {
  check32(blob.size)
  const tail = await bytes(blob, Math.max(0, blob.size - 65557), Math.min(blob.size, 65557))
  const end = view(tail)
  let pos = tail.length - 22
  while (pos >= 0 && (end.getUint32(pos, true) !== END ||
    pos + 22 + end.getUint16(pos + 20, true) !== tail.length)) pos--
  if (pos < 0) throw new Error('Missing ZIP directory. The file may be incomplete.')
  const count = end.getUint16(pos + 10, true)
  const size = end.getUint32(pos + 12, true)
  const start = end.getUint32(pos + 16, true)
  if (count === 65535 || start === LIMIT || size === LIMIT) throw new Error('ZIP64 archives are unsupported.')
  if (end.getUint32(pos + 4, true) || end.getUint16(pos + 8, true) !== count) {
    throw new Error('Split ZIP archives are unsupported.')
  }
  checkCount(count)
  if (size > MAX_INDEX) throw new Error('ZIP directory exceeds 16 MiB.')
  requireZip(start + size === blob.size - tail.length + pos)

  const raw = await bytes(blob, start, size)
  const index = view(raw)
  const records: RecordInfo[] = []
  pos = 0
  for (let i = 0; i < count; ++i) {
    requireZip(pos + 46 <= size && index.getUint32(pos, true) === CENTRAL)
    const flags = index.getUint16(pos + 8, true)
    const method = index.getUint16(pos + 10, true)
    if (flags & 0x2041 || method === 99) throw new Error('Encrypted ZIP files are unsupported.')
    if (method !== 0 && method !== 8) throw new Error('ZIP method ' + method + ' is unsupported. Use Store or DEFLATE.')
    requireZip((flags & ~(UTF8 | DEFERRED | 6)) === 0)
    const crc = index.getUint32(pos + 16, true)
    const packed = index.getUint32(pos + 20, true)
    const length = index.getUint32(pos + 24, true)
    const attr = index.getUint32(pos + 38, true)
    const offset = index.getUint32(pos + 42, true)
    check32(length)
    check32(packed)
    check32(offset)
    // Even an empty raw DEFLATE stream needs a final block and end marker.
    requireZip(index.getUint16(pos + 34, true) === 0 && (method === 8 ? packed >= 2 : packed === length))
    requireZip(length > 0 || crc === 0)

    const nameStart = pos + 46
    const extraStart = nameStart + index.getUint16(pos + 28, true)
    const extraEnd = extraStart + index.getUint16(pos + 30, true)
    pos = extraEnd + index.getUint16(pos + 32, true)
    requireZip(pos <= size && extraStart > nameStart && extraStart - nameStart <= 1025)
    const name = raw.subarray(nameStart, extraStart)
    const full = filename(name)
    const dir = full.endsWith('/')
    const path = dir ? full.slice(0, -1) : full
    extras(raw.subarray(extraStart, extraEnd), name, dir)
    regularEntry(attr >>> 28, dir, Boolean((attr & 0x448) || (!dir && (attr & 0x10))))
    requireZip(dir ? length === 0 && packed <= 64 : name.length <= 1024)
    records.push({ path, dir, method, flags, offset, packed, size: length, crc })
  }
  requireZip(pos === size)
  validatePaths(records)
  return { records, start }
}

async function* inflate(data: Blob) {
  let decoder: DecompressionStream
  try {
    decoder = new DecompressionStream('deflate-raw')
  } catch {
    throw new Error('This browser cannot decode raw DEFLATE. Try a current browser.')
  }

  // Bound expansion per transform call even if the browser returns a large
  // chunk from Blob.stream(). Downstream disk writes control further reads.
  let cursor = 0
  let block = new Uint8Array()
  const source = new ReadableStream({
    async pull(controller) {
      if (!block.length) {
        if (cursor === data.size) return controller.close()
        block = await bytes(data, cursor, Math.min(CHUNK, data.size - cursor))
        cursor += block.length
      }
      controller.enqueue(block.subarray(0, 8192))
      block = block.subarray(8192)
    },
  })
  const reader = source.pipeThrough(decoder).getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      yield value
    }
  } catch {
    throw new Error('Invalid DEFLATE stream. Try the original archive.')
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function* unpack(blob: Blob, start: number, record: RecordInfo) {
  const data = blob.slice(start, start + record.packed)
  let length = 0, crc = 0
  for await (const part of record.method ? inflate(data) : chunks(data)) {
    length += part.length
    if (length > record.size) throw new Error('ZIP data exceeds the declared file size.')
    crc = crc32(part, crc)
    yield part
  }
  if (length !== record.size || crc !== record.crc) {
    throw new Error('ZIP size or CRC-32 check failed. Try the original archive.')
  }
}

export async function readZip(blob: Blob): Promise<Entry[]> {
  const { records, start } = await directory(blob)
  // Walk the physical order. Every byte before the directory must belong to
  // exactly one record, including the optional descriptor after its data.
  records.sort((a, b) => a.offset - b.offset)
  requireZip((records[0]?.offset ?? start) === 0)
  const entries: Entry[] = []
  let cacheStart = 0
  let cache = new Uint8Array()
  async function take(offset: number, length: number) {
    requireZip(offset + length <= start)
    if (offset < cacheStart || offset + length > cacheStart + cache.length) {
      cacheStart = offset
      cache = await bytes(blob, offset, Math.min(start - offset, 128 * 1024))
    }
    return cache.subarray(offset - cacheStart, offset - cacheStart + length)
  }

  for (let i = 0; i < records.length; i++) {
    const record = records[i]
    const { offset, flags, method, path, dir, size, packed, crc } = record
    const next = records[i + 1]?.offset ?? start
    const local = view(await take(offset, 30))
    requireZip(local.getUint32(0, true) === LOCAL &&
      local.getUint16(6, true) === flags && local.getUint16(8, true) === method)
    const names = local.getUint16(26, true), fields = local.getUint16(28, true)
    const body = offset + 30 + names + fields
    const after = body + packed
    requireZip(names <= 1025 && after <= next)
    const metadata = await take(offset + 30, names + fields)
    const name = metadata.subarray(0, names)
    requireZip(filename(name) === (dir ? path + '/' : path))
    extras(metadata.subarray(names), name, dir)

    const deferred = Boolean(flags & DEFERRED)
    const expected = [crc, packed, size]
    expected.forEach((value, j) => {
      const actual = local.getUint32(14 + 4 * j, true)
      requireZip(actual === value || (deferred && actual === 0))
    })
    if (deferred) {
      const length = next - after
      requireZip(length === 12 || length === 16)
      const descriptor = view(await take(after, length))
      requireZip(length === 12 || descriptor.getUint32(0, true) === DESCRIPTOR)
      expected.forEach((value, j) => requireZip(descriptor.getUint32(length - 12 + 4 * j, true) === value))
    } else {
      requireZip(after === next)
    }
    const read = () => unpack(blob, body, record)
    if (dir && packed) {
      // Callers normally skip directory payloads, including deflated empty ones.
      for await (const _ of read()) { /* verified by unpack */ }
    }
    entries.push({ path, dir, size, crc, read })
  }
  return entries
}
