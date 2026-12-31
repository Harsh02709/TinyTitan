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
// Lowercase first so capital sharp S, sharp S and "ss" share a key. Uppercase
// expands ligatures and removes the contextual distinction between σ and ς.
export const fold = (name: string) => name.normalize('NFC').toLowerCase().toUpperCase().normalize('NFC')

export function checkName(name: string) {
  const key = fold(name)
  if (!name || /[<>:"\\/|?*\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]|[. ]$|[\ud800-\udfff]/u.test(name) ||
      device.test(key) || encoder.encode(name).length > 255) {
    throw Error('Unsafe or unsupported name. Use portable names without reserved characters, device names or trailing dots and spaces.')
  }
  return key
}

// Index one component per node. Repeated parents don't require building and
// normalizing every full prefix again. A file can never have descendants.
export function validatePaths(entries: { path: string; dir: boolean }[]) {
  if (entries.length > 10000) throw Error('The archive limit is 10,000 entries.')
  type Node = { name: string; dir: boolean; explicit: boolean; children?: Map<string, Node> }
  const root = new Map<string, Node>()
  const keys = new Map<string, string>()
  let count = 0
  for (const { path, dir } of entries) {
    const parts = path.split('/')
    if (parts.length > 64 || encoder.encode(path).length > 1024) throw Error('Path exceeds 64 levels or 1,024 UTF-8 bytes.')
    let children = root
    for (const [index, name] of parts.entries()) {
      let key = keys.get(name)
      if (!key) {
        key = checkName(name)
        keys.set(name, key)
      }
      const last = index === parts.length - 1
      let node = children.get(key)
      if (!node) {
        if (++count > 50000) throw Error('Too many nested directories.')
        node = { name, dir: !last || dir, explicit: last }
        children.set(key, node)
      } else if (node.name !== name || !node.dir || (last && (node.explicit || !dir))) {
        throw Error('Duplicate or conflicting paths. Rename items that differ only in case or Unicode spelling.')
      } else if (last) {
        node.explicit = true
      }
      if (!last) children = node.children ??= new Map()
    }
  }
}
