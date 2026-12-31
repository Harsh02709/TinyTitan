import { gzipSync } from 'fflate'
import { seed, type Dataset } from './benchmark-model'

// One complete gzip member per page. Fit the decimal target exactly with
// a variable-length RFC 1952 extra field, without truncating the stream.
const page = 250_000

function compressed(random: () => number) {
  const raw = new Uint8Array(320_000)
  for (let i = 0; i < raw.length; i++) raw[i] = random() & 63
  const gzip = gzipSync(raw, { level: 6, mtime: 0 })
  const extra = page - gzip.length - 2
  if (extra < 4 || extra > 65535) throw Error('Could not generate the compressed sample.')
  const bytes = new Uint8Array(page)
  bytes.set(gzip.subarray(0, 10))
  bytes[3] |= 4
  const header = new DataView(bytes.buffer)
  header.setUint16(10, extra, true)
  bytes.set([84, 84], 12) // TT subfield
  header.setUint16(14, extra - 4, true)
  for (let i = 16; i < 12 + extra; i++) bytes[i] = random() & 255
  bytes.set(gzip.subarray(10), 12 + extra)
  return bytes
}

export function* generate(dataset: Dataset, size: number) {
  if (!Number.isSafeInteger(size) || size < 0 || size % page !== 0) throw Error('Invalid sample size.')
  let state = Number(seed)
  function random() {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return state >>> 0
  }

  let index = 0, tick = 0, tail = ''
  const encoder = new TextEncoder()
  const zones = ['harbor', 'canyon', 'forest', 'ridge', 'lagoon']
  function line() {
    const id = index++
    if (dataset === 'text') return 'The quick brown fox jumps over the lazy dog.\n'
    if (dataset === 'code') return `function score${id}(x, y) { return x * ${1 + random() % 40} + y - ${random() % 50} }\n`
    if (dataset === 'records') return `{"id":${id},"station":${random() % 128},"temp":${random() % 400 / 10},"valid":${random() % 20 !== 0}}\n`
    tick += 1 + random() % 18
    const actor = random() % 64
    const zone = zones[Math.floor(tick / 1800) % zones.length]
    let event: string
    switch (random() % 6) {
      case 0: event = `pickup item=${random() % 256} count=${1 + random() % 5}`; break
      case 1: event = `hit target=${(actor + 1 + random() % 63) % 64} damage=${1 + random() % 60}`; break
      case 2: event = `heal amount=${1 + random() % 50}`; break
      default: event = `move x=${random() % 2048} y=${random() % 2048}`
    }
    return `tick=${tick} zone=${zone} player=${actor} ${event}\n`
  }

  for (let offset = 0; offset < size; offset += page) {
    if (dataset === 'gzip') yield compressed(random)
    else if (dataset === 'random' || dataset === 'zeros') {
      const chunk = new Uint8Array(page)
      if (dataset === 'random') for (let i = 0; i < chunk.length; i++) chunk[i] = random() & 255
      yield chunk
    } else {
      // All characters are ASCII. Keep a partial line across pages.
      while (tail.length < page) tail += line()
      yield encoder.encode(tail.slice(0, page))
      tail = tail.slice(page)
    }
  }
}
