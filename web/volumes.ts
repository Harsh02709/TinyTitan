import { crc32, validatePaths, type Source, type Progress } from './common'
import { slices } from './save'
import { diskLimit, volumePartLimit } from './jobs'

const manifest = 'volumes.txt'
const oneFolder = 'Choose the parts and volumes.txt together in one folder.'
const invalid = 'Invalid volumes.txt. Choose the original manifest and all matching parts.'

function decimal(text: string) {
  if (!/^(0|[1-9][0-9]{0,10})$/.test(text)) throw Error(invalid)
  return Number(text)
}

async function layout(blob: Blob) {
  if (!blob.size || blob.size > 65536) throw Error(invalid)
  const bytes = new Uint8Array(await blob.arrayBuffer())
  if (bytes.length !== blob.size || bytes.some(b => b > 127)) throw Error(invalid)
  const lines = new TextDecoder().decode(bytes).split('\n')
  const header = lines[0].split('\t')
  if (header.length !== 4 || header[0] !== 'TTVOLUMES' || header[1] !== '1') throw Error(invalid)
  const total = decimal(header[2]), width = decimal(header[3])
  // Match native/volumes.cpp, including v1 header, block and path overhead.
  if (total < 25 || total > 16 * 1024 ** 3 + (32 << 20) || !width || width > 0xffffffff) throw Error(invalid)
  const count = Math.ceil(total / width)
  if (count > volumePartLimit || lines.length !== count + 2 || lines.at(-1) !== '') throw Error(invalid)
  const checksums = lines.slice(1, -1).map(decimal)
  if (checksums.some(crc => crc > 0xffffffff)) throw Error(invalid)
  if (total > diskLimit) throw Error('Parts exceed 4 GiB. Use the TinyTitan CLI join command.')
  return { total, width, checksums }
}

// A drop may include one explicit folder. All files must be siblings, and
// the manifest can supply lengths and checksums but never a filename.
export async function readVolumes(files: Source[], start: (total: number) => Progress) {
  if (files.length > volumePartLimit + 2) throw Error('Choose one volume set with at most 4,096 parts.')
  validatePaths(files)
  const index = files.find(f => !f.dir && (f.path === manifest || f.path.endsWith('/' + manifest)))
  if (!index) throw Error('Include volumes.txt with all numbered parts.')
  const prefix = index.path.slice(0, -manifest.length)
  if (prefix.slice(0, -1).includes('/')) throw Error(oneFolder)
  const byName = new Map<string, Blob>()
  for (const {path, dir, blob} of files) {
    if (dir) {
      if (path + '/' !== prefix || blob.size) throw Error(oneFolder)
      continue
    }
    if (path.slice(0, path.lastIndexOf('/') + 1) !== prefix) throw Error(oneFolder)
    byName.set(path.slice(prefix.length), blob)
  }
  const { total, width, checksums } = await layout(index.blob)
  const parts: Blob[] = []
  const name = (i: number) => 'part-' + String(i + 1).padStart(4, '0')
  for (let i = 0; i < checksums.length; i++) {
    const part = byName.get(name(i))
    if (!part) throw Error('Missing ' + name(i) + '. Include every part of the archive.')
    if (part.size !== Math.min(width, total - i * width)) throw Error('Incorrect size for ' + name(i) + '.')
    parts.push(part)
  }
  if (byName.size !== parts.length + 1) throw Error('Remove extra files from the selection and try again.')

  // Validate every length before reading any payload. Compose a Blob from
  // the original parts so block reads can cross boundaries without a full copy.
  const progress = start(total)
  for (const [i, part] of parts.entries()) {
    let crc = 0
    for await (const bytes of slices(part)) {
      crc = crc32(bytes, crc)
      progress(bytes.length)
    }
    if (crc !== checksums[i]) throw Error('CRC-32 mismatch in ' + name(i) + '. Get a fresh copy of that part.')
  }
  return { archive:new File(parts, 'Split archive'), count:parts.length }
}
