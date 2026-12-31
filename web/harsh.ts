import {
  crc32, validatePaths, type Entry, type Preset, type Progress, type Sink, type Source,
} from './common'
import { blockSizes, defaultBlock as BLOCK } from './jobs'

const HEADER = Uint8Array.of(72, 65, 82, 83, 72, 26, 1, 0)
const FOOTER = 17
const MAX_BYTES = 16 * 2 ** 30
const MAX_BLOCKS = 1_000_000
const MODE = ['Store', 'RLE', 'LZ77', 'LZ77 + Huffman']
const EFFORT = { fast: 0, balanced: 1, maximum: 2, ultra: 3, auto: 4 }

interface Codec extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  input_buffer(): number
  output_buffer(): number
  encode(length: number, effort: number): number
  decode(length: number, expected: number): number
}

let loading: Promise<Codec> | undefined

async function loadCodec() {
  try {
    const response = await fetch('./codec.wasm')
    if (!response.ok) throw Error()
    const wasm = await WebAssembly.instantiate(await response.arrayBuffer())
    return wasm.instance.exports as Codec
  } catch {
    loading = undefined
    throw Error('Could not load the TinyTitan codec. Reconnect and reload in a browser with WebAssembly.')
  }
}

function codec() {
  return loading ??= loadCodec()
}

// No awaits between copying into the shared buffer and copying out a result.
// This also allows two distinct entry readers to alternate blocks safely.
function run(wasm: Codec, data: Uint8Array, request: { effort: number } | { expected: number }) {
  const memory = new Uint8Array(wasm.memory.buffer)
  memory.set(data, wasm.input_buffer())
  let length: number
  if ('expected' in request) {
    length = wasm.decode(data.length, request.expected)
    if (length !== request.expected) throw Error('Invalid TinyTitan block data.')
  } else {
    length = wasm.encode(data.length, request.effort)
    if (length < 2 || length > data.length + 1) throw Error('TinyTitan block encoding failed.')
  }
  const start = wasm.output_buffer()
  return memory.slice(start, start + length)
}

function store(raw: Uint8Array) {
  const packed = new Uint8Array(raw.length + 1)
  packed.set(raw, 1)
  return packed
}

async function bytes(blob: Source['blob'], offset: number, length: number) {
  const result = new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer())
  if (result.length !== length) throw Error('File ended early. Try selecting it again.')
  return result
}

function checkSize(total: number) {
  if (!Number.isSafeInteger(total) || total < 0 || total > MAX_BYTES) {
    throw Error('TinyTitan archives support up to 16 GiB of decoded data.')
  }
}

export async function writeHarsh(
  files: Source[], preset: Preset, sink: Sink, progress: Progress, chosen?: (method: string) => void,
  blockSize = BLOCK,
) {
  if (!blockSizes.includes(blockSize)) throw Error('Unsupported TinyTitan block size.')
  validatePaths(files)
  let total = 0
  for (const { dir, blob } of files) {
    checkSize(blob.size)
    if (dir && blob.size) throw Error('A directory cannot contain file data.')
    checkSize(total += blob.size)
  }

  const encoder = new TextEncoder()
  let offset = 0, metadata = 0
  async function put(data: Uint8Array, meta = true) {
    if (meta) metadata = crc32(data, metadata)
    await sink(data)
    offset += data.length
  }
  await put(HEADER.slice(), false)
  for (const { path, blob, dir } of files) {
    const name = encoder.encode(path)
    const entry = new DataView(new ArrayBuffer(11 + name.length))
    entry.setUint8(0, dir ? 2 : 1)
    entry.setUint16(1, name.length, true)
    new Uint8Array(entry.buffer).set(name, 3)
    entry.setBigUint64(3 + name.length, BigInt(blob.size), true)
    await put(new Uint8Array(entry.buffer))

    let crc = 0
    for (let pos = 0; pos < blob.size; pos += blockSize) {
      const raw = await bytes(blob, pos, Math.min(blockSize, blob.size - pos))
      const packed = preset === 'store' ? store(raw) : run(await codec(), raw, { effort: EFFORT[preset] })
      chosen?.(MODE[packed[0]])
      const descriptor = new DataView(new ArrayBuffer(12))
      descriptor.setUint32(0, raw.length, true)
      descriptor.setUint32(4, packed.length, true)
      descriptor.setUint32(8, crc32(raw), true)
      crc = crc32(raw, crc)
      await put(new Uint8Array(descriptor.buffer))
      await put(packed, false)
      progress(raw.length)
    }
    const checksum = new DataView(new ArrayBuffer(4))
    checksum.setUint32(0, crc, true)
    await put(new Uint8Array(checksum.buffer))
  }

  const end = new DataView(new ArrayBuffer(FOOTER))
  end.setUint8(0, 255)
  end.setUint32(1, files.length, true)
  end.setUint32(5, metadata, true)
  end.setBigUint64(9, BigInt(offset), true)
  await sink(new Uint8Array(end.buffer))
}

function valid(ok: boolean) {
  if (!ok) throw Error('Damaged or incomplete TinyTitan archive. Try the original file.')
}

function view(data: Uint8Array) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength)
}

// Small sequential metadata reads share a window. Skip large payloads until
// their entry is selected, then read each block independently.
function reader(blob: Blob) {
  let window = new Uint8Array()
  let start = 0
  return async (offset: number, length: number) => {
    valid(offset + length <= blob.size)
    if (offset < start || offset + length > start + window.length) {
      start = offset
      window = await bytes(blob, start, Math.min(blob.size - start, Math.max(16384, length)))
    }
    return window.subarray(offset - start, offset - start + length)
  }
}

// Store validated descriptor triples in pages, at most 12 MiB even if a
// malicious archive uses a million tiny blocks. Offsets follow from lengths.
class BlockIndex {
  private pages: Uint32Array[] = []
  count = 0

  add(raw: number, packed: number, checksum: number) {
    if (this.count === MAX_BLOCKS) throw Error('Too many TinyTitan blocks.')
    const i = this.count++
    if (i % 4096 === 0) this.pages.push(new Uint32Array(4096 * 3))
    const page = this.pages[Math.floor(i / 4096)]
    const pos = (i % 4096) * 3
    page[pos] = raw
    page[pos + 1] = packed
    page[pos + 2] = checksum
  }

  async *unpack(blob: Blob, offset: number, first: number, end: number, size: number, expected: number) {
    if (first === end) return // The index already checked the empty file CRC.
    const take = reader(blob)
    const wasm = await codec()
    // A valid archive can have a million one-byte blocks. Avoid creating a
    // million Blob parts or disk writes while still checking each block.
    const batch = Math.min(size, 64 * 1024)
    let pending: Uint8Array | undefined
    let used = 0
    let crc = 0
    for (let i = first; i < end; i++) {
      const page = this.pages[Math.floor(i / 4096)]
      const pos = (i % 4096) * 3
      const packed = await take(offset + 12, page[pos + 1])
      const raw = run(wasm, packed, { expected: page[pos] })
      if (crc32(raw) !== page[pos + 2]) throw Error('TinyTitan block CRC-32 check failed.')
      crc = crc32(raw, crc)
      offset += 12 + packed.length
      if (pending && used + raw.length > batch) {
        yield pending.subarray(0, used)
        pending = undefined
        used = 0
      }
      if (!pending && (raw.length >= batch || i + 1 === end)) {
        yield raw
      } else {
        pending ??= new Uint8Array(batch)
        pending.set(raw, used)
        used += raw.length
      }
    }
    if (crc !== expected) throw Error('TinyTitan file CRC-32 check failed.')
    if (pending) yield pending.subarray(0, used)
  }
}

export async function readHarsh(blob: Blob): Promise<Entry[]> {
  valid(Number.isSafeInteger(blob.size) && blob.size >= HEADER.length + FOOTER)
  const take = reader(blob)
  const header = await take(0, HEADER.length)
  if (!HEADER.every((value, i) => header[i] === value)) {
    throw Error('Unknown TinyTitan signature, version or flags.')
  }
  const end = blob.size - FOOTER
  const footer = view(await take(end, FOOTER))
  valid(footer.getUint8(0) === 255 && footer.getBigUint64(9, true) === BigInt(end))
  const count = footer.getUint32(1, true)
  if (count > 10_000) throw Error('The archive limit is 10,000 entries.')

  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  const entries: Entry[] = []
  const blocks = new BlockIndex()
  let offset = HEADER.length, total = 0, metadata = 0
  async function field(length: number) {
    valid(offset + length <= end)
    const data = await take(offset, length)
    offset += length
    metadata = crc32(data, metadata)
    return view(data)
  }
  for (let i = 0; i < count; i++) {
    const entry = await field(3)
    const type = entry.getUint8(0)
    const length = entry.getUint16(1, true)
    valid((type === 1 || type === 2) && length > 0 && length <= 1024)
    const dir = type === 2
    const name = await field(length)
    let path: string
    try {
      path = decoder.decode(name)
    } catch {
      throw Error('Invalid UTF-8 path in TinyTitan archive.')
    }
    const wide = (await field(8)).getBigUint64(0, true)
    valid(!dir || wide === 0n)
    if (wide > BigInt(MAX_BYTES - total)) throw Error('Decoded data exceeds 16 GiB.')
    const size = Number(wide)
    total += size

    const start = offset, first = blocks.count
    let left = size
    while (left) {
      const descriptor = await field(12)
      const raw = descriptor.getUint32(0, true)
      const packed = descriptor.getUint32(4, true)
      valid(raw > 0 && raw <= BLOCK && raw <= left && packed >= 2 && packed <= raw + 1)
      valid(offset + packed <= end)
      blocks.add(raw, packed, descriptor.getUint32(8, true))
      offset += packed
      left -= raw
    }
    const last = blocks.count
    const crc = (await field(4)).getUint32(0, true)
    valid(size > 0 || crc === 0)
    entries.push({ path, dir, size, crc, read: () => blocks.unpack(blob, start, first, last, size, crc) })
  }

  valid(offset === end)
  if (metadata !== footer.getUint32(5, true)) throw Error('TinyTitan metadata CRC-32 check failed.')
  validatePaths(entries)
  return entries
}
