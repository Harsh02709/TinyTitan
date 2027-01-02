// Copy optimization runs only after consent. Unsupported structures keep their
// original bytes. No viewer opens the document or follows external references.
import { PDFDocument, PDFName, PDFNumber, PDFPageLeaf, PDFPageTree, PDFRawStream } from 'pdf-lib'
import type { Source } from './common'
import { dimensions, type Photo } from './photos'
import { readZip } from './zip'
import { roundTrip } from './roundtrip'

type Reencode = (file: Blob, type: Photo, quality: number) => Promise<Blob | undefined>
const MiB = 1024 * 1024

const officeSpecs = {
  pptx: ['ppt/presentation.xml', 'presentationml.presentation', 'presentation'],
  docx: ['word/document.xml', 'wordprocessingml.document', 'document'],
  xlsx: ['xl/workbook.xml', 'spreadsheetml.sheet', 'workbook'],
} as const
type Office = keyof typeof officeSpecs

async function smallerImage(blob: Blob, type: Photo, quality: number, photo: Reencode,
  declared?: readonly [number, number]) {
  const size = dimensions(new Uint8Array(await blob.arrayBuffer()), type, true)
  if (!size || (declared && (declared[0] !== size[0] || declared[1] !== size[1]))) return
  const copy = await photo(blob, type, quality)
  if (!copy?.size || copy.size >= blob.size) return
  const check = dimensions(new Uint8Array(await copy.arrayBuffer()), type, true)
  if (check && check[0] === size[0] && check[1] === size[1]) return copy
}

// Check the package content type and the main XML part, not just the extension.
async function isOffice(contents: Map<string, Blob>, kind: Office) {
  const [main, type, root] = officeSpecs[kind]
  const types = contents.get('[Content_Types].xml')
  const rels = contents.get('_rels/.rels')
  const part = contents.get(main)
  if (!types || !rels || !part || types.size + rels.size > MiB) return false
  const [header, links, document] = await Promise.all([types.text(), rels.text(), part.slice(0, 8192).text()])
  if (/digital-signature|macroEnabled|macroSheet|activeX|vbaProject|<!DOCTYPE/i.test(header + links + document)) return false
  const mime = 'application/vnd.openxmlformats-officedocument.' + type + '.main+xml'
  const overrides = header.match(/<Override\s[^<>]+>/g)
  const references = links.match(/<Relationship\s[^<>]+>/g)
  const has = (tag: string, key: string, value: string) =>
    tag.includes(key + '="' + value + '"') || tag.includes(key + "='" + value + "'")
  return overrides?.some(t => has(t, 'PartName', '/' + main) && has(t, 'ContentType', mime)) &&
    references?.some(t => /\/officeDocument["']/.test(t) &&
      (has(t, 'Target', main) || has(t, 'Target', '/' + main))) &&
    new RegExp('<(?:[a-zA-Z]+:)?' + root + '(?:\\s|/?>)').test(document)
}

async function office(file: Blob, kind: Office, quality: number, photo: Reencode) {
  const entries = await readZip(file)
  if (entries.length > 1024 || entries.reduce((n, entry) => n + entry.size, 0) > 32 * MiB ||
    entries.some(e => /(^|\/)(_xmlsignatures|activeX|macrosheets|vbaproject\.bin|origin\.sigs)(\/|$)/i.test(e.path))) return

  // Finish every iterator to check lengths and CRCs before touching any image.
  const files: Source[] = []
  for (const { path, dir, read } of entries) {
    const pieces: BlobPart[] = []
    for await (const chunk of read()) pieces.push(chunk.slice())
    files.push({ path, dir, blob: new Blob(pieces) })
  }
  if (!await isOffice(new Map(files.map(f => [f.path, f.blob])), kind)) return
  const media = officeSpecs[kind][0].split('/')[0] + '/media/'
  let count = 0
  for (const item of files) {
    const ext = /\.(jpe?g|png|webp)$/i.exec(item.path)?.[1].toLowerCase()
    if (item.dir || !item.path.startsWith(media) || !ext || count >= 64) continue
    count++
    const result = await smallerImage(item.blob, ext === 'png' || ext === 'webp' ? ext : 'jpeg', quality, photo)
    if (result) item.blob = result
  }
  // Preserve paths, relationships and original XML, even for unknown parts.
  // A full decode and comparison checks the rebuilt ZIP against the chosen copies.
  const { archive } = await roundTrip(files, 'ultra', 'zip')
  return archive
}

// pdf-lib inflates object and cross-reference streams during load. Only accept
// single-revision classic tables as input so that an unknown compressed index
// cannot force an unbounded allocation. Stream payloads otherwise stay encoded.
function classicPdf(data: Uint8Array) {
  const text = new TextDecoder('latin1').decode(data)
  const tail = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)
  if (!text.startsWith('%PDF-1.') || !tail || !text.startsWith('xref', Number(tail[1])) ||
      text.indexOf('startxref') !== tail.index) return false
  const names = text.replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  if (/\/(?:ObjStm|XRef(?:Stm)?|Prev|Encrypt|Sig|ByteRange|AcroForm|Perms|Linearized)\b/.test(names)) return false
  if (/\/(?:JavaScript|JS|Launch|SubmitForm|GoToR|GoToE|RichMedia|XFA|Filespec|EmbeddedFile)\b/.test(names)) return false
  if (/\b0\s+0\s+obj\b|\/Length\s*-|\b\d{16,}\b/.test(text)) return false
  let objects = 0
  for (const _ of text.matchAll(/\bendobj\b/g)) if (++objects > 8192) return false
  return objects > 0
}

// Check child relationships explicitly, before letting a recursive reader
// traverse a page tree that could be cyclic or repeat entire subtrees.
function pageCount(doc: PDFDocument) {
  const visited = new Set<PDFPageTree | PDFPageLeaf>()
  function walk(node: PDFPageTree | PDFPageLeaf, depth: number): number {
    if (depth > 32 || visited.has(node) || visited.size > 2048) throw Error('Unsupported page tree.')
    visited.add(node)
    if (node instanceof PDFPageLeaf) return 1
    const kids = node.Kids()
    let count = 0
    for (let i = 0; i < kids.size(); ++i) {
      const child = kids.lookup(i)
      if (!(child instanceof PDFPageTree || child instanceof PDFPageLeaf) || child.Parent() !== node)
        throw Error('Invalid page tree.')
      count += walk(child, depth + 1)
    }
    if (count !== node.Count().asNumber()) throw Error('Invalid page count.')
    return count
  }
  return walk(doc.catalog.Pages(), 0)
}

function simpleJpeg(stream: PDFRawStream) {
  const dict = stream.dict
  return dict.get(PDFName.of('Subtype')) === PDFName.of('Image') &&
    dict.get(PDFName.of('Filter')) === PDFName.of('DCTDecode') &&
    dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceRGB') &&
    dict.lookup(PDFName.of('BitsPerComponent'), PDFNumber).asNumber() === 8 &&
    !['Decode', 'DecodeParms', 'SMask', 'Mask', 'ImageMask', 'F', 'Alternates'].some(key => dict.has(PDFName.of(key)))
}

async function pdf(file: Blob, quality: number, photo: Reencode) {
  const data = new Uint8Array(await file.arrayBuffer())
  if (!classicPdf(data)) return
  const options = { updateMetadata:false, throwOnInvalidObject:true }
  const doc = await PDFDocument.load(data, options)
  const pages = pageCount(doc)
  if (!pages || pages > 1024 || doc.context.largestObjectNumber > 65535) return
  let count = 0
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || !simpleJpeg(object) || count >= 64) continue
    count++
    const blob = new Blob([object.contents.slice()], { type:'image/jpeg' })
    const result = await smallerImage(blob, 'jpeg', quality, photo, [
      object.dict.lookup(PDFName.of('Width'), PDFNumber).asNumber(),
      object.dict.lookup(PDFName.of('Height'), PDFNumber).asNumber()
    ])
    if (result) {
      const stream = PDFRawStream.of(object.dict.clone(), new Uint8Array(await result.arrayBuffer()))
      doc.context.assign(ref, stream)
    }
  }
  const output = await doc.save({ addDefaultPage:false, updateFieldAppearances:false, useObjectStreams:true })
  if (output.length >= data.length) return
  const reopened = await PDFDocument.load(output, options)
  if (pageCount(reopened) !== pages) return
  // Every object should return with the same reference, dictionary and stream
  // bytes as the optimized copy, including fonts and original text commands.
  for (const [ref, before] of doc.context.enumerateIndirectObjects()) {
    const after = reopened.context.lookup(ref)
    if (before instanceof PDFRawStream) {
      if (!(after instanceof PDFRawStream) || before.dict.toString() !== after.dict.toString() ||
        after.contents.length !== before.contents.length || !before.contents.every((b, i) => b === after.contents[i])) return
    } else if (before.toString() !== after?.toString()) return
  }
  return new Blob([output.slice()], { type:'application/pdf' })
}

export async function optimizeDocument(file: Blob, kind: 'pdf' | Office, quality: number, photo: Reencode) {
  if (!file.size || file.size > 16 * MiB || !Number.isFinite(quality) || quality < 0 || quality > 1) return
  try {
    const result = kind === 'pdf' ? await pdf(file, quality, photo) : await office(file, kind, quality, photo)
    if (result && result.size < file.size) return result
  } catch {
    // An unsupported or unreadable document stays untouched.
    return
  }
}
