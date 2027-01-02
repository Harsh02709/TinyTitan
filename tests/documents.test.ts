import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { optimizeDocument } from '../web/documents'

// roundTrip reports progress through the dedicated worker in a browser.
const old = Object.getOwnPropertyDescriptor(globalThis, 'self')
Object.defineProperty(globalThis, 'self', { configurable:true, value:{ postMessage() {} } })
after(() => old ? Object.defineProperty(globalThis, 'self', old) : Reflect.deleteProperty(globalThis, 'self'))

// A solid 16 x 16 orange JPEG and an equivalent copy with a comment.
// Removing the comment simulates a smaller result from the photo callback.
const jpeg = new Uint8Array(Buffer.from(
  '/9j/4AAQSkZJRgABAgAAAQABAAD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJ' +
  'CQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAA' +
  'AAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCtAR06f//Z', 'base64'))
const original = Uint8Array.of(255, 216, 255, 254, 4, 2, ...new Uint8Array(1024).fill(97), ...jpeg.slice(2))
const skip = async () => undefined

test('classic PDF keeps both pages and text streams while updating a JPEG', async () => {
  const doc = await PDFDocument.create({ updateMetadata:false })
  doc.setTitle('Sample')
  const ref = await doc.embedJpg(original)
  const page = doc.addPage([180, 300])
  page.drawImage(ref, { x:10, y:15 })
  doc.addPage([220, 310]).drawText('keep me')
  const before = await doc.save({ useObjectStreams:false })
  let calls = 0
  const result = await optimizeDocument(new Blob([before]), 'pdf', .7, async (blob, type, quality) => {
    assert.equal(type, 'jpeg')
    assert.equal(quality, .7)
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), original)
    calls++
    return new Blob([jpeg], {type:'image/jpeg'})
  })
  assert.ok(result && result.size < before.length)
  assert.equal(calls, 1)
  const restored = await PDFDocument.load(await result.arrayBuffer(), { updateMetadata:false })
  assert.equal(restored.getTitle(), 'Sample')
  assert.deepEqual(restored.getPages().map(p => p.getSize()), [{width:180, height:300}, {width:220, height:310}])
  assert.deepEqual(restored.context.lookup(ref.ref, PDFRawStream).contents, jpeg)
  assert.equal(restored.getPage(1).node.Contents()?.toString(), doc.getPage(1).node.Contents()?.toString())
  assert.equal(await optimizeDocument(result, 'pdf', .7, skip), undefined)
})

test('skip signed, encrypted, truncated and oversized PDF inputs', async () => {
  const doc = await PDFDocument.create({ updateMetadata:false })
  doc.addPage()
  const plain = await doc.save({ useObjectStreams:false })
  for (const key of ['ByteRange', 'Sig', 'Encrypt', 'AcroForm', 'Prev', 'XRefStm']) {
    doc.catalog.set(PDFName.of(key), PDFName.of('Test'))
    const data = await doc.save({ useObjectStreams:false })
    assert.equal(await optimizeDocument(new Blob([data]), 'pdf', .8, skip), undefined)
    doc.catalog.delete(PDFName.of(key))
  }
  assert.equal(await optimizeDocument(new Blob([plain.slice(0,-10)]), 'pdf', .8, skip), undefined)
  assert.equal(await optimizeDocument(new Blob([new Uint8Array(16 << 20), plain]), 'pdf', .8, skip), undefined)
})

const packages = {
  pptx:['ppt/presentation.xml', 'presentationml.presentation', 'presentation'],
  docx:['word/document.xml', 'wordprocessingml.document', 'document'],
  xlsx:['xl/workbook.xml', 'spreadsheetml.sheet', 'workbook']
}
function parts(kind: keyof typeof packages) {
  const [path,type,root] = packages[kind]
  const media = path.split('/')[0] + '/media/image1.jpeg'
  const entries: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<Types><Override PartName="/' + path +
      '" ContentType="application/vnd.openxmlformats-officedocument.' + type + '.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships><Relationship Type="urn:test/officeDocument" Target="/' +
      path + '"/></Relationships>'),
    [path]: strToU8('<' + root + '>' + 'content '.repeat(700) + '</' + root + '>'),
    [media]:original,
    'docProps/thumbnail.jpeg':original
  }
  return { entries, media }
}

const stored = (entries: Record<string, Uint8Array>) => new Blob([zipSync(entries, {level:0})])

for (const kind of ['pptx','docx','xlsx'] as const) {
  test(kind + ' preserves package relationships, XML and non-media parts', async () => {
    const { entries, media } = parts(kind)
    const baseline = stored(entries)
    const result = await optimizeDocument(baseline, kind, .75, async (blob, type, quality) => {
      assert.equal(type, 'jpeg')
      assert.equal(quality, .75)
      assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), original)
      return new Blob([jpeg])
    })
    assert.ok(result && result.size < baseline.size)
    assert.deepEqual({ ...unzipSync(new Uint8Array(await result.arrayBuffer())) }, { ...entries, [media]:jpeg })
    assert.deepEqual({ ...unzipSync(new Uint8Array(await baseline.arrayBuffer())) }, entries)
    assert.equal(await optimizeDocument(result, kind, .75, skip), undefined)
  })
}

test('skip wrong formats, missing metadata, active or signed packages and corrupt ZIP entries', async () => {
  const {entries} = parts('pptx')
  const corrupt = new Uint8Array(await stored(entries).arrayBuffer())
  corrupt[60] ^= 1
  const many = Object.fromEntries(Array.from({length:1025}, (_,i) => ['extra/' + i, new Uint8Array()]))
  const noTypes = { ...entries }
  delete noTypes['[Content_Types].xml']
  for (const file of [
    stored(parts('docx').entries), stored(noTypes), new Blob([corrupt]),
    stored({ ...entries, '_xmlsignatures/sig1.xml':jpeg }), stored({ ...entries, 'ppt/vbaProject.bin':jpeg }),
    stored({ ...entries, ...many }), stored({ ...entries, '../file':jpeg })
  ]) assert.equal(await optimizeDocument(file, 'pptx', .7, skip), undefined)
})
