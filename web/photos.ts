export type Photo = 'jpeg' | 'png' | 'webp'
const maxPixels = 16_777_216
const maxBytes = 24 << 20

// Bound the canvas before decoding. Avoid flattening animations or compound pictures.
export function dimensions(data: Uint8Array, type: Photo, embedded = false) {
  if (data.length < 24) return
  const v = new DataView(data.buffer, data.byteOffset, data.length)
  function size(w: number, h: number) {
    if (w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= maxPixels) return [w,h] as const
  }
  if (type === 'png') {
    if (v.getUint32(0) !== 0x89504e47 || v.getUint32(4) !== 0x0d0a1a0a ||
        v.getUint32(12) !== 0x49484452 || v.getUint32(8) !== 13) return
    for (let pos = 8; pos + 12 <= data.length;) {
      const id = v.getUint32(pos + 4)
      if (id === 0x6163544c || (embedded && id === 0x65584966)) return // acTL, eXIf
      pos += 12 + v.getUint32(pos)
      if (id === 0x49454e44 && pos === data.length) return size(v.getUint32(16), v.getUint32(20))
    }
  } else if (type === 'webp') {
    if (v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57454250 ||
        v.getUint32(4,true) + 8 !== data.length) return
    for (let pos = 12; pos + 8 <= data.length;) {
      const id = v.getUint32(pos), len = v.getUint32(pos + 4,true)
      if (id === 0x414e494d || id === 0x414e4d46 || (embedded && id === 0x45584946)) return
      pos += 8 + len + (len & 1)
      if (pos > data.length) return
    }
    if (data.length < 30) return
    const tag = v.getUint32(12)
    if (tag === 0x56503858 && !(data[20] & 2)) {
      const u24 = (i:number) => v.getUint16(i,true) + data[i+2] * 65536
      return size(1 + u24(24), 1 + u24(27))
    }
    if (tag === 0x56503820) return size(v.getUint16(26,true) & 16383, v.getUint16(28,true) & 16383)
    if (tag === 0x5650384c) {
      const bits = v.getUint32(21,true)
      return size(1 + (bits & 16383), 1 + ((bits >>> 14) & 16383))
    }
  } else {
    if (v.getUint16(0) !== 0xffd8 || v.getUint16(data.length-2) !== 0xffd9) return
    let frame
    for (let pos = 2; pos + 4 <= data.length;) {
      if (data[pos++] !== 255) return
      while (data[pos] === 255) pos++
      const id = data[pos++]
      if (id === 0xda) return frame
      if (pos+2 > data.length) return
      const len = v.getUint16(pos)
      if (len < 2 || pos + len > data.length) return
      if (id === 0xe2 && len >= 6 && v.getUint32(pos+2) === 0x4d504600) return
      if (id === 0xe1 && embedded) return
      if (id === 0xc0 || id === 0xc1 || id === 0xc2) {
        if (len < 8 || frame) return
        frame = size(v.getUint16(pos+5),v.getUint16(pos+3))
        if (!frame) return
      }
      pos += len
    }
  }
}

export async function optimizePhoto(file: Blob, type: Photo, quality: number, embedded = true) {
  if (!file.size || file.size > maxBytes || typeof OffscreenCanvas === 'undefined') return
  const wh = dimensions(new Uint8Array(await file.arrayBuffer()), type, embedded)
  if (!wh) return
  const bitmap = await createImageBitmap(file)
  try {
    const {width, height} = bitmap
    if (width * height !== wh[0]*wh[1] || (embedded && (width !== wh[0] || height !== wh[1]))) return
    const canvas = new OffscreenCanvas(width,height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(bitmap,0,0)
    // Keep the format of an embedded asset so its document references stay valid.
    const mime = type === 'png' && !embedded ? 'image/webp' : 'image/' + type
    const copy = await canvas.convertToBlob({type:mime,quality})
    if (!copy.size || copy.size >= file.size || copy.type !== mime || ctx.isContextLost?.()) return
    const check = await createImageBitmap(copy)
    try {
      if (check.width === width && check.height === height) return copy
    } finally { check.close() }
  } finally { bitmap.close() }
}
