export type Source = { path: string; dir: boolean; blob: Blob }
export type Entry = {
  path: string
  dir: boolean
  size: number
  crc: number
  read: () => AsyncIterable<Uint8Array>
}
export type Preset = 'fast' | 'balanced' | 'maximum' | 'ultra' | 'auto' | 'store'
export type Sink = (data: Uint8Array) => Promise<void>
export type Progress = (bytes: number) => void

const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let b = 0; b < 8; b++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0)
  return i
})

export function crc32(data: Uint8Array, previous = 0) {
  let crc = ~previous
  for (const byte of data) crc = table[(crc ^ byte) & 255] ^ (crc >>> 8)
  return ~crc >>> 0
}

const encoder = new TextEncoder()
const device = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|clock\$|conin\$|conout\$) *(?:\.|$)/i
export const fold = (name: string) => name.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC')

export function checkName(name: string) {
  if (!name || /[<>:"\\/|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|[. ]$|[\ud800-\udfff]/u.test(name) ||
      device.test(name) || encoder.encode(name).length > 255) {
    throw Error('Unsafe or unsupported name. Use portable names without reserved characters, device names or trailing dots and spaces.')
  }
}

// Include implied directories. A file can never be an ancestor of another entry.
export function validatePaths(entries: { path: string; dir: boolean }[]) {
  if (entries.length > 10000) throw Error('The archive limit is 10,000 entries.')
  const nodes = new Map<string, { path: string; dir: boolean; explicit: boolean }>()
  for (const { path, dir } of entries) {
    const parts = path.split('/')
    if (parts.length > 64 || encoder.encode(path).length > 1024) throw Error('Path exceeds 64 levels or 1,024 UTF-8 bytes.')
    let prefix = ''
    for (const [index, name] of parts.entries()) {
      checkName(name)
      const last = index === parts.length - 1
      prefix += (prefix ? '/' : '') + name
      const key = fold(prefix)
      const old = nodes.get(key)
      if (old && (old.path !== prefix || !old.dir || (last && (old.explicit || !dir)))) {
        throw Error('Duplicate or conflicting paths. Rename items that differ only in case or Unicode spelling.')
      }
      if (!old || last) nodes.set(key, { path: prefix, dir: !last || dir, explicit: last })
      if (nodes.size > 50000) throw Error('Too many nested directories.')
    }
  }
}
